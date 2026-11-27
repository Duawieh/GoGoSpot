// zip 读取：只做解压，从内存里的 zip 按文件名取内容。
// 不支持加密、多卷、zip64——便携包用不到。deflate 交给 zlib。

struct ZipEntry {
    string name;
    int    method = 0;      // 0 存储 / 8 deflate
    size_t compSize = 0;    // 压缩后大小
    size_t rawSize = 0;     // 原始大小
    size_t localOffset = 0; // 本地头在文件里的位置
};

static unsigned zipRd16(const unsigned char* p) {
    return (unsigned)p[0] | ((unsigned)p[1] << 8);
}

static unsigned long zipRd32(const unsigned char* p) {
    return (unsigned long)p[0] | ((unsigned long)p[1] << 8)
         | ((unsigned long)p[2] << 16) | ((unsigned long)p[3] << 24);
}

// 从末尾往前找中央目录结束记录；注释最长 64KB，所以只看最后 64KB + 22
static bool zipReadEntries(const string& data, std::vector<ZipEntry>& out) {
    out.clear();
    if (data.size() < 22) return false;

    const unsigned char* b = (const unsigned char*)data.data();
    size_t n = data.size();
    size_t lo = n > 65557 ? n - 65557 : 0;
    size_t eocd = string::npos;
    for (size_t i = n - 22 + 1; i-- > lo; ) {
        if (b[i] == 0x50 && b[i + 1] == 0x4b && b[i + 2] == 0x05 && b[i + 3] == 0x06) {
            eocd = i;
            break;
        }
    }
    if (eocd == string::npos) return false;

    unsigned count = zipRd16(b + eocd + 10);
    size_t cdOff = zipRd32(b + eocd + 16);
    if (cdOff >= n) return false;

    size_t p = cdOff;
    for (unsigned i = 0; i < count; ++i) {
        if (p + 46 > n || zipRd32(b + p) != 0x02014b50) return false;
        ZipEntry e;
        e.method      = (int)zipRd16(b + p + 10);
        e.compSize    = zipRd32(b + p + 20);
        e.rawSize     = zipRd32(b + p + 24);
        unsigned nameLen    = zipRd16(b + p + 28);
        unsigned extraLen   = zipRd16(b + p + 30);
        unsigned commentLen = zipRd16(b + p + 32);
        e.localOffset = zipRd32(b + p + 42);
        if (p + 46 + nameLen > n) return false;
        e.name.assign((const char*)b + p + 46, nameLen);
        out.push_back(e);
        p += 46 + nameLen + extraLen + commentLen;
    }
    return true;
}

static bool zipExtract(const string& data, const ZipEntry& e, string& out) {
    out.clear();
    const unsigned char* b = (const unsigned char*)data.data();
    size_t n = data.size();

    if (e.localOffset + 30 > n || zipRd32(b + e.localOffset) != 0x04034b50) return false;
    unsigned nameLen  = zipRd16(b + e.localOffset + 26);
    unsigned extraLen = zipRd16(b + e.localOffset + 28);
    size_t start = e.localOffset + 30 + nameLen + extraLen;
    if (start + e.compSize > n) return false;

    if (e.method == 0) {
        out.assign((const char*)b + start, e.compSize);
        return out.size() == e.rawSize;
    }
    if (e.method != 8) return false;
    if (e.rawSize == 0) return true;      // 空文件不用解

    // zip 里存的是裸 deflate 流，没有 zlib 头，所以用 -MAX_WBITS
    out.resize(e.rawSize);
    z_stream zs{};
    zs.next_in   = (Bytef*)(b + start);
    zs.avail_in  = (uInt)e.compSize;
    zs.next_out  = (Bytef*)&out[0];
    zs.avail_out = (uInt)e.rawSize;
    if (inflateInit2(&zs, -MAX_WBITS) != Z_OK) { out.clear(); return false; }
    int rc = inflate(&zs, Z_FINISH);
    inflateEnd(&zs);
    if (rc != Z_STREAM_END) { out.clear(); return false; }
    out.resize((size_t)zs.total_out);
    return zs.total_out == e.rawSize;
}
