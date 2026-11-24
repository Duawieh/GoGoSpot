// 网页标题：给关联材料里的网址取一个可读名字。
// 抓不到（超时、非 HTML、没有 title）就返回空串，前端回退到路径最后一段。

// 页面声明了什么编码就用什么；没声明按 UTF-8。国内不少站点仍是 GBK。
static UINT sniffCharset(const string& body) {
    size_t n = body.size() < 4096 ? body.size() : 4096;
    string h = body.substr(0, n);
    std::transform(h.begin(), h.end(), h.begin(),
                   [](unsigned char c) { return (char)tolower(c); });
    size_t p = h.find("charset=");
    if (p == string::npos) return CP_UTF8;
    p += 8;
    string cs;
    while (p < h.size() && (isalnum((unsigned char)h[p]) || h[p] == '-' || h[p] == '_')) {
        cs += h[p++];
    }
    if (cs == "gbk" || cs == "gb2312" || cs == "gb18030") return 936;
    if (cs == "big5") return 950;
    return CP_UTF8;
}

static wstring bytesToWide(const string& s, UINT cp) {
    if (s.empty()) return wstring();
    int n = MultiByteToWideChar(cp, 0, s.data(), (int)s.size(), nullptr, 0);
    if (n <= 0) return wstring();
    wstring w((size_t)n, L'\0');
    MultiByteToWideChar(cp, 0, s.data(), (int)s.size(), &w[0], n);
    return w;
}

// 标题里常见的几个实体，够用即可
static void unescapeHtml(wstring& s) {
    struct Ent { const wchar_t* from; const wchar_t* to; };
    static const Ent ents[] = {
        { L"&amp;", L"&" },   { L"&lt;", L"<" },     { L"&gt;", L">" },
        { L"&quot;", L"\"" }, { L"&apos;", L"'" },   { L"&#39;", L"'" },
        { L"&nbsp;", L" " },  { L"&mdash;", L"—" },  { L"&ndash;", L"–" },
        { L"&hellip;", L"…" },
    };
    for (const Ent& e : ents) {
        size_t pos = 0;
        size_t fromLen = wcslen(e.from);
        while ((pos = s.find(e.from, pos)) != wstring::npos) {
            s.replace(pos, fromLen, e.to);
            pos += wcslen(e.to);
        }
    }
}

static string fetchPageTitle(const wstring& url) {
    // 标题在 head 里，读满 256KB 足够；再大就不值得为一个名字等下去
    HttpReply rep = httpGetText(url, 2500, 256 * 1024);
    if (!rep.ok || rep.body.empty()) return string();
    const string& body = rep.body;

    string lower = body;
    std::transform(lower.begin(), lower.end(), lower.begin(),
                   [](unsigned char c) { return (char)tolower(c); });
    size_t open = lower.find("<title");
    if (open == string::npos) return string();
    size_t gt = lower.find('>', open);
    if (gt == string::npos) return string();
    size_t close = lower.find("</title", gt);
    if (close == string::npos) return string();

    wstring w = bytesToWide(body.substr(gt + 1, close - gt - 1), sniffCharset(body));

    // 压掉换行和连续空格，标题通常带缩进
    wstring flat;
    for (wchar_t c : w) {
        if (c == L'\r' || c == L'\n' || c == L'\t') c = L' ';
        if (c == L' ' && !flat.empty() && flat.back() == L' ') continue;
        flat += c;
    }
    while (!flat.empty() && flat.front() == L' ') flat.erase(flat.begin());
    while (!flat.empty() && flat.back() == L' ') flat.pop_back();
    unescapeHtml(flat);
    if (flat.empty()) return string();
    if (flat.size() > 40) flat = flat.substr(0, 39) + L"…";
    return wtou8(flat);
}

static Response apiLinkTitle(const string& rawUrl) {
    if (rawUrl.empty()) return jsonError(400, "missing url");
    wstring u = u8tow(rawUrl);
    if (u.rfind(L"http://", 0) != 0 && u.rfind(L"https://", 0) != 0) {
        return jsonError(400, "only http(s)");
    }

    string title = fetchPageTitle(u);
    string out = "\"title\":\"";
    jsonEscapeInto(title, out);
    out += '"';
    return jsonOk(out);
}
