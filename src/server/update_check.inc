// 检查更新：读 web/mirrors.json，逐个镜像取最新版本号。
// 只查版本，不下载；下载与替换的流程另说。
// 各平台怎么解析在 mirror_protocol.inc，这里只管网络、超时和汇总。

static Response apiCheckUpdate() {
    string raw;
    if (!readFileAll(gWebDir + L"\\mirrors.json", raw) || raw.empty()) {
        return jsonError(500, "mirrors.json missing");
    }

    JParser mp(raw);
    JVal root;
    if (!mp.parse(root)) return jsonError(500, "mirrors.json broken");
    JVal* arr = root.get("mirrors");
    if (!arr || arr->kind != JVal::Arr) return jsonError(500, "mirrors.json broken");

    int cur[3];
    parseVersionTriple(GOGOSPOT_VERSION, cur);

    string results;
    string bestVer, bestPage, bestAsset, bestShaUrl, bestSha;
    int best[3] = {0, 0, 0};
    bool haveBest = false;
    int okCount = 0;

    for (auto& item : arr->arr) {
        if (item.kind != JVal::Obj) continue;

        MirrorCheck m;
        JVal* jn = item.get("name");
        JVal* jt = item.get("type");
        JVal* ju = item.get("url");
        m.name = (jn && jn->kind == JVal::Str) ? jn->str : "mirror";
        m.type = (jt && jt->kind == JVal::Str) ? jt->str : "";
        m.url  = (ju && ju->kind == JVal::Str) ? ju->str : "";

        if (!m.url.empty()) {
            // GitHub API 不带 User-Agent 会直接 403
            wstring headers = L"Accept: application/json\r\nUser-Agent: GoGoSpot\r\n";
            HttpReply rep = httpGetText(u8tow(m.url), 5000, 128 * 1024, headers);
            if (rep.ok && rep.status >= 200 && rep.status < 300) {
                m.ok = parseMirrorBody(m.type, rep.body, m);
            }
            // 仓库一个 Release 都没发时 /releases/latest 返回 404，
            // 退到同仓库的 /tags 再试一次，免得清单里要写两条
            if (!m.ok && rep.status == 404 && m.type == "github-release") {
                string alt = m.url;
                size_t p = alt.find("/releases/latest");
                if (p != string::npos) {
                    alt = alt.substr(0, p) + "/tags";
                    HttpReply rep2 = httpGetText(u8tow(alt), 5000, 128 * 1024, headers);
                    if (rep2.ok && rep2.status >= 200 && rep2.status < 300) {
                        m.ok = parseMirrorBody("github-tags", rep2.body, m);
                    }
                }
            }
        }

        if (m.ok) {
            ++okCount;
            int v[3];
            parseVersionTriple(m.version, v);
            if (!haveBest || compareVersion(v, best) > 0) {
                best[0] = v[0]; best[1] = v[1]; best[2] = v[2];
                bestVer = m.version;
                bestPage = m.page;
                bestAsset = m.assetUrl;
                bestShaUrl = m.shaUrl;
                haveBest = true;
            }
        }

        if (!results.empty()) results += ',';
        results += "{\"name\":\"";
        jsonEscapeInto(m.name, results);
        results += "\",\"ok\":";
        results += m.ok ? "true" : "false";
        if (m.ok) {
            results += ",\"version\":\"";
            jsonEscapeInto(m.version, results);
            results += '"';
        }
        results += '}';
    }

    // 有 .sha256 就取回来，只要前 64 个十六进制字符（兼容 "hash  filename" 写法）；
    // 取不到就留空，下载后不做哈希校验，不影响更新
    if (!bestShaUrl.empty()) {
        HttpReply rep = httpGetText(u8tow(bestShaUrl), 5000, 4096,
                                    L"Accept: text/plain\r\nUser-Agent: GoGoSpot\r\n");
        if (rep.ok && rep.status >= 200 && rep.status < 300) {
            for (char c : rep.body) {
                if (c >= 'A' && c <= 'F') c = (char)(c + 32);
                bool hex = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
                if (hex) {
                    bestSha += c;
                    if (bestSha.size() == 64) break;
                } else if (!bestSha.empty()) {
                    break;
                }
            }
            if (bestSha.size() != 64) bestSha.clear();
        }
    }

    // 一个都没成功才算失败；部分成功就按成功的那个比
    if (okCount == 0) return jsonError(502, "all mirrors failed");

    string out = "\"current\":\"";
    jsonEscapeInto(string(GOGOSPOT_VERSION), out);
    out += "\",\"latest\":\"";
    jsonEscapeInto(bestVer, out);
    out += "\",\"page\":\"";
    jsonEscapeInto(bestPage, out);
    out += "\",\"asset\":\"";
    jsonEscapeInto(bestAsset, out);
    out += "\",\"sha\":\"";
    jsonEscapeInto(bestSha, out);
    out += "\",\"newer\":";
    out += (compareVersion(best, cur) > 0) ? "true" : "false";
    out += ",\"results\":[";
    out += results;
    out += ']';
    return jsonOk(out);
}
