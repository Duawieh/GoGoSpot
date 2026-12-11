// 镜像协议：把各平台返回的内容解析成版本号。
// 新增平台在这里加一个 versionFromXxx，并在 parseMirrorBody 里登记。
// 只做解析，不发请求；网络和超时由 update_check.inc 负责。

struct MirrorCheck {
    string name;
    string type;
    string url;
    bool   ok = false;
    string version;   // 规范成 x.y.z，不带 v
    string page;      // 可选的发布页
    string assetUrl;  // 安装包下载地址，有才能自动更新
    string shaUrl;    // 同版本包的 .sha256 地址，没有就空着
};

// "v1.0.10" / "1.0.10" / "GoGoSpot v1.0.10" → {1,0,10}
// 只认十进制数字，位数不限；至少两段，缺的段按 0。
static bool parseVersionTriple(const string& s, int out[3]) {
    out[0] = out[1] = out[2] = 0;
    size_t i = 0;
    while (i < s.size() && !isdigit((unsigned char)s[i])) ++i;
    if (i >= s.size()) return false;

    int idx = 0;
    while (idx < 3) {
        if (i >= s.size() || !isdigit((unsigned char)s[i])) break;
        long long v = 0;
        while (i < s.size() && isdigit((unsigned char)s[i])) {
            if (v < 1000000) v = v * 10 + (s[i] - '0');
            ++i;
        }
        out[idx++] = (int)v;
        if (i < s.size() && s[i] == '.') { ++i; continue; }
        break;
    }
    return idx >= 2;
}

static int compareVersion(const int a[3], const int b[3]) {
    for (int i = 0; i < 3; ++i) {
        if (a[i] != b[i]) return a[i] < b[i] ? -1 : 1;
    }
    return 0;
}

static string formatVersion(const int v[3]) {
    char buf[48];
    snprintf(buf, sizeof buf, "%d.%d.%d", v[0], v[1], v[2]);
    return buf;
}

// GitHub Release API：tag_name 是版本，html_url 是发布页
static bool versionFromGithubRelease(const string& body, MirrorCheck& m) {
    JParser p(body);
    JVal root;
    if (!p.parse(root) || root.kind != JVal::Obj) return false;

    JVal* tag = root.get("tag_name");
    if (!tag || tag->kind != JVal::Str) return false;
    int v[3];
    if (!parseVersionTriple(tag->str, v)) return false;
    m.version = formatVersion(v);

    JVal* html = root.get("html_url");
    if (html && html->kind == JVal::Str) m.page = html->str;

    // 资产里找便携包；名字不固定，按 GoGoSpot-*.zip 认
    JVal* assets = root.get("assets");
    if (assets && assets->kind == JVal::Arr) {
        string zipName;
        for (auto& a : assets->arr) {
            if (a.kind != JVal::Obj) continue;
            JVal* an = a.get("name");
            JVal* au = a.get("browser_download_url");
            if (!an || an->kind != JVal::Str || !au || au->kind != JVal::Str) continue;
            const string& nm = an->str;
            if (nm.compare(0, 9, "GoGoSpot-") != 0) continue;
            if (nm.size() < 4 || nm.compare(nm.size() - 4, 4, ".zip") != 0) continue;
            m.assetUrl = au->str;
            zipName = nm;
            break;
        }

        // 同名的 .sha256 一起取；没有就留空，下载后不做哈希校验
        if (!zipName.empty()) {
            string want = zipName + ".sha256";
            for (auto& a : assets->arr) {
                if (a.kind != JVal::Obj) continue;
                JVal* an = a.get("name");
                JVal* au = a.get("browser_download_url");
                if (!an || an->kind != JVal::Str || !au || au->kind != JVal::Str) continue;
                if (an->str == want) { m.shaUrl = au->str; break; }
            }
        }
    }
    return true;
}

// 仓库还没发 Release 时的退路：/tags 返回按时间倒序的数组，取第一个能解析的
static bool versionFromGithubTags(const string& body, MirrorCheck& m) {
    JParser p(body);
    JVal root;
    if (!p.parse(root) || root.kind != JVal::Arr) return false;
    for (auto& t : root.arr) {
        if (t.kind != JVal::Obj) continue;
        JVal* n = t.get("name");
        if (!n || n->kind != JVal::Str) continue;
        int v[3];
        if (!parseVersionTriple(n->str, v)) continue;
        m.version = formatVersion(v);
        return true;
    }
    return false;
}

// 纯文本镜像：整个响应体就是一个版本号
static bool versionFromPlain(const string& body, MirrorCheck& m) {
    int v[3];
    if (!parseVersionTriple(body, v)) return false;
    m.version = formatVersion(v);
    return true;
}

// 按清单里的 type 分发。未知类型直接失败，调用方按「这个镜像没取到」处理。
static bool parseMirrorBody(const string& type, const string& body, MirrorCheck& m) {
    if (type == "github-release") return versionFromGithubRelease(body, m);
    if (type == "github-tags")    return versionFromGithubTags(body, m);
    if (type == "plain")          return versionFromPlain(body, m);
    return false;
}
