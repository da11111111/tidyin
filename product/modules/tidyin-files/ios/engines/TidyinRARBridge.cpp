#include "TidyinRARBridge.h"

#include <new>
#include <string>
#include <vector>
#include <locale>
#include <codecvt>

#define _UNIX
#include "dll.hpp"

struct TidyinRARReader {
    HANDLE archive = nullptr;
    std::string currentName;
    std::string missingVolume;
    TidyinRARConsumer consumer = nullptr;
    void *context = nullptr;
};

static int CALLBACK receive(unsigned int message, long userData, long first, long second) {
    auto &reader = *reinterpret_cast<TidyinRARReader *>(userData);
    if (message == UCM_NEEDPASSWORD || message == UCM_NEEDPASSWORDW) return -1;
    if (message == UCM_LARGEDICT) return -1;
    if (message == UCM_CHANGEVOLUMEW && second == RAR_VOL_ASK) {
        try {
            std::wstring_convert<std::codecvt_utf8<wchar_t>> converter;
            reader.missingVolume = converter.to_bytes(reinterpret_cast<const wchar_t *>(first));
        } catch (...) {
            reader.missingVolume.clear();
        }
        return -1;
    }
    if (message == UCM_CHANGEVOLUME && second == RAR_VOL_ASK) return -1;
    if (message == UCM_PROCESSDATA && reader.consumer) {
        if (second < 0 || !reader.consumer(reader.context, reinterpret_cast<const void *>(first),
                                           static_cast<size_t>(second))) return -1;
    }
    return 1;
}

TidyinRARReader *tidyin_rar_open(const char *path, unsigned int *flags, unsigned int *error) {
    auto *reader = new (std::nothrow) TidyinRARReader;
    if (!reader) { *error = ERAR_NO_MEMORY; return nullptr; }
    RAROpenArchiveDataEx input{};
    std::wstring filename;
    try {
        std::wstring_convert<std::codecvt_utf8<wchar_t>> converter;
        filename = converter.from_bytes(path);
    } catch (...) {
        *error = ERAR_BAD_DATA;
        delete reader;
        return nullptr;
    }
    input.ArcNameW = filename.data();
    input.OpenMode = RAR_OM_EXTRACT;
    input.Callback = receive;
    input.UserData = reinterpret_cast<long>(reader);
    reader->archive = RAROpenArchiveEx(&input);
    *flags = input.Flags;
    *error = input.OpenResult;
    if (!reader->archive || *error != ERAR_SUCCESS) {
        tidyin_rar_close(reader);
        return nullptr;
    }
    return reader;
}

void tidyin_rar_close(TidyinRARReader *reader) {
    if (reader->archive) RARCloseArchive(reader->archive);
    delete reader;
}

int tidyin_rar_next(TidyinRARReader *reader, const char **name, uint64_t *size, unsigned int *flags, bool *redirect) {
    try {
        // Use the extended spelling and reject entries the library cannot decode unambiguously.
        std::vector<wchar_t> fullName(65'536, L'\0');
        RARHeaderDataEx entry{};
        entry.FileNameEx = fullName.data();
        entry.FileNameExSize = static_cast<unsigned int>(fullName.size());
        int result = RARReadHeaderEx(reader->archive, &entry);
        if (result != ERAR_SUCCESS) return result;
        if (fullName[0] == L'\0' || fullName.back() != L'\0') return ERAR_BAD_DATA;
        std::wstring_convert<std::codecvt_utf8<wchar_t>> converter;
        reader->currentName = converter.to_bytes(fullName.data());
        *name = reader->currentName.c_str();
        *size = (static_cast<uint64_t>(entry.UnpSizeHigh) << 32) | entry.UnpSize;
        *flags = entry.Flags;
        *redirect = entry.RedirType != 0 ||
            (entry.HostOS == 3 && (entry.FileAttr & 0170000) == 0120000);
        return ERAR_SUCCESS;
    } catch (...) {
        return ERAR_BAD_DATA;
    }
}

int tidyin_rar_skip(TidyinRARReader *reader) {
    return RARProcessFile(reader->archive, RAR_SKIP, nullptr, nullptr);
}

int tidyin_rar_read(TidyinRARReader *reader, TidyinRARConsumer consumer, void *context) {
    reader->consumer = consumer;
    reader->context = context;
    // Test mode decodes and validates the stream without extracting to arbitrary paths.
    int result = RARProcessFile(reader->archive, RAR_TEST, nullptr, nullptr);
    reader->consumer = nullptr;
    reader->context = nullptr;
    return result;
}

const char *tidyin_rar_missing_volume(const TidyinRARReader *reader) {
    return reader->missingVolume.empty() ? nullptr : reader->missingVolume.c_str();
}
