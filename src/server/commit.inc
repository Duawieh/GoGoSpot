// 更新提交：替换完文件后由本进程拉起新版本、确认它真的起来了。
// 失败就地把 .old 换回来，再由本进程拉起旧版。整条链路都在本进程内完成，
// 不依赖外部看门狗——从看门狗里 CreateProcess 拉起的子进程在部分机器上会加载失败。

// 把起不来的新 exe 挪成 .bad，.old 拷回正式名。只动 exe，不碰 data。
static void restoreOldExeFiles() {
    wstring exe = gRoot + L"\\GoGoSpot.exe";
    wstring old = exe + L".old";
    wstring bad = exe + L".bad";

    DeleteFileW(bad.c_str());
    bool moved = false;
    for (int i = 0; i < 15 && !moved; ++i) {
        moved = MoveFileExW(exe.c_str(), bad.c_str(), MOVEFILE_REPLACE_EXISTING) != 0;
        if (!moved) Sleep(200);
    }
    if (moved) CopyFileW(old.c_str(), exe.c_str(), FALSE);
}

// 按原来的参数拉起 exe，返回进程句柄供等待；失败返回 nullptr。
// 不用 --wait-pid：监听已经关掉，端口是空的，带上它反而会与本进程互等。
static HANDLE spawnApp(const wstring& exe, const wstring& args) {
    wstring cmd = L"\"" + exe + L"\"";
    if (!args.empty()) cmd += L" " + args;

    STARTUPINFOW si{};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi{};
    if (!CreateProcessW(exe.c_str(), &cmd[0], nullptr, nullptr, FALSE, 0, nullptr,
                        gRoot.c_str(), &si, &pi)) {
        return nullptr;
    }
    CloseHandle(pi.hThread);
    return pi.hProcess;
}

// 等新进程把版本号报出来；进程提前退出或超时都算失败。
static bool waitHealthVersion(const string& version, HANDLE proc, DWORD timeoutMs) {
    DWORD deadline = GetTickCount() + timeoutMs;
    while (GetTickCount() < deadline) {
        if (proc && WaitForSingleObject(proc, 0) == WAIT_OBJECT_0) return false;

        string raw;
        if (readFileAll(gDataDir + L"\\.port", raw)) {
            while (!raw.empty() && (raw.back() == '\r' || raw.back() == '\n' || raw.back() == ' '))
                raw.pop_back();
            if (!raw.empty()) {
                HttpReply r = httpGetText(u8tow("http://127.0.0.1:" + raw + "/api/health"),
                                          1000, 8192);
                if (r.ok && r.body.find("\"version\":\"" + version + "\"") != string::npos)
                    return true;
            }
        }
        Sleep(400);
    }
    return false;
}

// 替换完成后调用：后台线程跑「停监听 → 拉新版 → 等健康 → 失败回滚 → 退出」。
// 停监听必须在新进程启动前完成，否则新进程会被单实例检测挡住。
void serverStartUpdateCommit(const string& version) {
    string ver = version;
    wstring args = gLaunchArgs;

    std::thread([ver, args]() {
        // 先把 /api/update/apply 的响应送出去，再关监听
        Sleep(300);
        serverStop();

        wstring exe = gRoot + L"\\GoGoSpot.exe";
        HANDLE proc = spawnApp(exe, args);
        bool ok = proc && waitHealthVersion(ver, proc, 45000);

        if (!ok) {
            if (proc) {
                TerminateProcess(proc, 0);
                WaitForSingleObject(proc, 3000);
            }
            // 新版没起来：文件换回旧版，再由本进程拉起旧版
            restoreOldExeFiles();
            HANDLE back = spawnApp(exe, args);
            if (back) CloseHandle(back);
            appNotify(L"更新失败，已恢复到上一版本");
        }
        if (proc) CloseHandle(proc);
        appQuit();
    }).detach();
}
