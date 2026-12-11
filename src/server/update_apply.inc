// 应用更新：下载 → 校验 → 解压 → 原地替换。
// 所有文件都在安装目录内：临时区是 <安装目录>\.update\，不写 %TEMP%、不碰注册表。
// 替换顺序见 docs/update-plan.md 第四节。

static const int UPD_IDLE     = 0;
static const int UPD_DOWNLOAD = 1;
static const int UPD_VERIFY   = 2;
static const int UPD_UNPACK   = 3;
static const int UPD_READY    = 4;
static const int UPD_FAIL     = 5;

struct UpdateJob {
    std::mutex mtx;
    int    phase = UPD_IDLE;
    long long done = 0;
    long long total = 0;
    string message;
    string version;
    wstring stage;          // .update\<version>
    bool   running = false;
};

static UpdateJob g_update;
static std::thread g_updateThread;

static wstring updateRoot() { return gRoot + L"\\.update"; }

// 取路径的父目录，用于建子目录
static wstring parentDir(const wstring& p) {
    size_t pos = p.find_last_of(L"\\/");
    return (pos == wstring::npos) ? wstring() : p.substr(0, pos);
}

// 递归删目录。删不掉就跳过，不报错——残留留给下次启动清。
static void removeTree(const wstring& dir) {
    if (!dirExists(dir)) return;
    WIN32_FIND_DATAW fd{};
    wstring pat = dir + L"\\*";
    HANDLE h = FindFirstFileW(pat.c_str(), &fd);
    if (h == INVALID_HANDLE_VALUE) return;
    do {
        wstring name = fd.cFileName;
        if (name == L"." || name == L"..") continue;
        wstring full = dir + L"\\" + name;
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            removeTree(full);
        } else {
            DeleteFileW(full.c_str());
        }
    } while (FindNextFileW(h, &fd));
    FindClose(h);
    RemoveDirectoryW(dir.c_str());
}

// 下载到文件，边走边算 SHA256。返回空串表示成功，否则是失败原因。
static string downloadZip(const wstring& url, const wstring& dst, UpdateJob& job, string& shaHex) {
    bool https = false;
    wstring host, path;
    WORD port = 0;
    if (!crackHttpUrl(url, https, host, port, path)) return "地址无效";

    HINTERNET ses = WinHttpOpen(L"GoGoSpot/1.0", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                                WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!ses) return "网络初始化失败";
    WinHttpSetTimeouts(ses, 5000, 5000, 15000, 30000);

    string err;
    HANDLE out = INVALID_HANDLE_VALUE;
    HINTERNET con = WinHttpConnect(ses, host.c_str(), port, 0);
    HINTERNET req = nullptr;
    if (con) {
        req = WinHttpOpenRequest(con, L"GET", path.c_str(), nullptr, WINHTTP_NO_REFERER,
                                 WINHTTP_DEFAULT_ACCEPT_TYPES, https ? WINHTTP_FLAG_SECURE : 0);
    }
    if (req &&
        WinHttpSendRequest(req, WINHTTP_NO_ADDITIONAL_HEADERS, 0,
                           WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
        WinHttpReceiveResponse(req, nullptr)) {

        DWORD status = 0, len = sizeof(status);
        WinHttpQueryHeaders(req, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                            WINHTTP_HEADER_NAME_BY_INDEX, &status, &len, WINHTTP_NO_HEADER_INDEX);
        if (status < 200 || status >= 300) {
            err = "服务器返回 " + std::to_string((int)status);
        } else {
            DWORD total = 0;
            len = sizeof(total);
            WinHttpQueryHeaders(req, WINHTTP_QUERY_CONTENT_LENGTH | WINHTTP_QUERY_FLAG_NUMBER,
                                WINHTTP_HEADER_NAME_BY_INDEX, &total, &len, WINHTTP_NO_HEADER_INDEX);
            job.total = total;

            out = CreateFileW(dst.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS,
                              FILE_ATTRIBUTE_NORMAL, nullptr);
            if (out == INVALID_HANDLE_VALUE) {
                err = "写文件失败，安装目录可能不可写";
            } else {
                Sha256 sha;
                sha.init();
                char buf[16384];
                DWORD got = 0;
                while (WinHttpReadData(req, buf, sizeof(buf), &got) && got > 0) {
                    DWORD wr = 0;
                    if (!WriteFile(out, buf, got, &wr, nullptr) || wr != got) {
                        err = "写文件失败";
                        break;
                    }
                    sha.update(buf, got);
                    job.done += got;
                }
                if (err.empty()) {
                    unsigned char d[32];
                    sha.final(d);
                    static const char* hex = "0123456789abcdef";
                    shaHex.clear();
                    for (int i = 0; i < 32; ++i) {
                        shaHex += hex[d[i] >> 4];
                        shaHex += hex[d[i] & 15];
                    }
                }
                CloseHandle(out);
            }
        }
    } else {
        err = "连接失败";
    }

    if (req) WinHttpCloseHandle(req);
    if (con) WinHttpCloseHandle(con);
    WinHttpCloseHandle(ses);
    return err;
}

// 从 zip 里只取 GoGoSpot.exe 和 web/ 下的文件，解到 stage 目录
static string unpackZip(const wstring& zipPath, const wstring& stage) {
    string data;
    if (!readFileAll(zipPath, data)) return "读安装包失败";

    std::vector<ZipEntry> list;
    if (!zipReadEntries(data, list)) return "安装包格式不对";

    int count = 0;
    for (const ZipEntry& e : list) {
        bool want = (e.name == "GoGoSpot.exe") || (e.name.compare(0, 4, "web/") == 0);
        if (!want) continue;

        string body;
        if (!zipExtract(data, e, body)) return "解压失败：" + e.name;

        wstring rel = u8tow(e.name);
        for (wchar_t& c : rel) if (c == L'/') c = L'\\';
        wstring dst = stage + L"\\" + rel;

        wstring parent = parentDir(dst);
        if (!parent.empty() && !ensureDir(parent)) return "建目录失败";
        if (!writeFileAtomic(dst, body)) return "写文件失败：" + e.name;
        ++count;
    }
    return count > 0 ? string() : "包里没有可用的文件";
}

// 把源目录里的文件逐个覆盖到目标目录。被占用的跳过，下次启动再补。
static void copyDirOver(const wstring& src, const wstring& dst) {
    WIN32_FIND_DATAW fd{};
    wstring pat = src + L"\\*";
    HANDLE h = FindFirstFileW(pat.c_str(), &fd);
    if (h == INVALID_HANDLE_VALUE) return;
    do {
        wstring name = fd.cFileName;
        if (name == L"." || name == L"..") continue;
        wstring from = src + L"\\" + name;
        wstring to   = dst + L"\\" + name;

        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            ensureDir(to);
            copyDirOver(from, to);
        } else {
            // 先写临时名再替换，单文件是原子的
            wstring tmp = to + L".new";
            DeleteFileW(tmp.c_str());
            if (CopyFileW(from.c_str(), tmp.c_str(), FALSE)) {
                if (!MoveFileExW(tmp.c_str(), to.c_str(), MOVEFILE_REPLACE_EXISTING)) {
                    DeleteFileW(tmp.c_str());   // 目标被占用，留给下次
                }
            }
        }
    } while (FindNextFileW(h, &fd));
    FindClose(h);
}

// 执行替换。成功返回空串，失败返回原因（此时旧 exe 仍在原位）。
static string applyStagedFiles() {
    wstring root = gRoot;
    wstring stageExe = g_update.stage + L"\\GoGoSpot.exe";
    if (!fileExists(stageExe)) return "暂存区里没有 exe";

    wstring curExe = root + L"\\GoGoSpot.exe";
    wstring newExe = root + L"\\GoGoSpot.exe.new";
    wstring oldExe = root + L"\\GoGoSpot.exe.old";

    DeleteFileW(newExe.c_str());
    if (!CopyFileW(stageExe.c_str(), newExe.c_str(), FALSE))
        return "写新 exe 失败，安装目录可能不可写";

    DeleteFileW(oldExe.c_str());
    if (!MoveFileW(curExe.c_str(), oldExe.c_str()))
        return "旧 exe 改名失败，可能被杀毒软件占用";

    if (!MoveFileW(newExe.c_str(), curExe.c_str())) {
        MoveFileW(oldExe.c_str(), curExe.c_str());     // 立刻退回去
        return "替换 exe 失败";
    }

    copyDirOver(g_update.stage + L"\\web", root + L"\\web");
    return string();
}

static void updateWorker(wstring url, string wantSha, string version) {
    std::string err;

    {
        std::lock_guard<std::mutex> lk(g_update.mtx);
        g_update.phase = UPD_DOWNLOAD;
        g_update.done = 0;
        g_update.total = 0;
    }

    ensureDir(updateRoot());
    wstring stage = updateRoot() + L"\\" + u8tow(version);
    wstring zip = updateRoot() + L"\\" + u8tow(version) + L".zip";

    string shaHex;
    err = downloadZip(url, zip, g_update, shaHex);

    if (err.empty()) {
        std::lock_guard<std::mutex> lk(g_update.mtx);
        g_update.phase = UPD_VERIFY;
        if (!wantSha.empty() && _stricmp(shaHex.c_str(), wantSha.c_str()) != 0) {
            err = "校验不通过，文件可能不完整";
        }
    }

    if (err.empty()) {
        {
            std::lock_guard<std::mutex> lk(g_update.mtx);
            g_update.phase = UPD_UNPACK;
        }
        removeTree(stage);
        ensureDir(stage);
        err = unpackZip(zip, stage);
    }

    if (err.empty()) {
        DeleteFileW(zip.c_str());
        std::lock_guard<std::mutex> lk(g_update.mtx);
        g_update.phase = UPD_READY;
        g_update.stage = stage;
        g_update.version = version;
        g_update.running = false;
        return;
    }

    DeleteFileW(zip.c_str());
    removeTree(stage);
    std::lock_guard<std::mutex> lk(g_update.mtx);
    g_update.phase = UPD_FAIL;
    g_update.message = err;
    g_update.running = false;
}

static Response apiUpdateStart(const string& rawUrl, const string& rawSha, const string& rawVer) {
    std::lock_guard<std::mutex> lk(g_update.mtx);
    if (g_update.running) return jsonError(409, "already running");

    // 正式镜像走 https；本机地址放行，方便自测和局域网补充源
    bool isHttps = rawUrl.rfind("https://", 0) == 0;
    bool isLocal = rawUrl.rfind("http://127.0.0.1", 0) == 0 ||
                   rawUrl.rfind("http://localhost", 0) == 0;
    if (!isHttps && !isLocal) return jsonError(400, "only https");
    if (rawVer.empty()) return jsonError(400, "missing version");

    // 只留版本号里的数字和点，避免拿去拼路径时带出别的字符
    string ver;
    for (char c : rawVer) {
        if (isdigit((unsigned char)c) || c == '.') ver += c;
    }
    if (ver.empty()) return jsonError(400, "bad version");

    if (g_updateThread.joinable()) g_updateThread.join();

    g_update.phase = UPD_DOWNLOAD;
    g_update.done = 0;
    g_update.total = 0;
    g_update.message.clear();
    g_update.version = ver;
    g_update.stage.clear();
    g_update.running = true;

    g_updateThread = std::thread(updateWorker, u8tow(rawUrl), rawSha, ver);
    return jsonOk("\"started\":true");
}

static Response apiUpdateProgress() {
    std::lock_guard<std::mutex> lk(g_update.mtx);
    string out = "\"phase\":" + std::to_string(g_update.phase);
    out += ",\"done\":" + std::to_string(g_update.done);
    out += ",\"total\":" + std::to_string(g_update.total);
    out += ",\"version\":\"";
    jsonEscapeInto(g_update.version, out);
    out += "\",\"message\":\"";
    jsonEscapeInto(g_update.message, out);
    out += '"';
    return jsonOk(out);
}

// 应用更新：替换后启动新进程并退出。调用方拿到的响应可能来不及送回，前端要容忍。
static Response apiUpdateApply() {
    {
        std::lock_guard<std::mutex> lk(g_update.mtx);
        if (g_update.phase != UPD_READY) return jsonError(409, "not ready");
    }

    string err = applyStagedFiles();
    if (!err.empty()) {
        std::lock_guard<std::mutex> lk(g_update.mtx);
        g_update.phase = UPD_FAIL;
        g_update.message = err;
        return jsonError(500, err);
    }

    // 暂存区留着也没用，能删就删；删不掉的由新进程启动时清
    removeTree(updateRoot());

    // 重启交给提交线程：停监听、拉新版本、等健康检查，失败就换回旧版
    serverStartUpdateCommit(g_update.version);
    return jsonOk("\"applied\":true");
}

// 启动时清上次更新留下的东西。.old 留一分钟再删：新版本刚起来就崩的话，
// 这段时间里还能退回旧版，不至于连备份都没了。
static void sweepUpdateLeftovers() {
    DeleteFileW((gRoot + L"\\GoGoSpot.exe.new").c_str());
    DeleteFileW((gRoot + L"\\GoGoSpot.exe.bad").c_str());
    removeTree(updateRoot());

    wstring old = gRoot + L"\\GoGoSpot.exe.old";
    if (fileExists(old)) {
        std::thread([old]() {
            Sleep(60000);
            DeleteFileW(old.c_str());
        }).detach();
    }
}
