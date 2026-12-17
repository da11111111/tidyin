#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct TidyinRARReader TidyinRARReader;
typedef bool (*TidyinRARConsumer)(void *context, const void *data, size_t count);

TidyinRARReader *tidyin_rar_open(const char *path, unsigned int *flags, unsigned int *error);
void tidyin_rar_close(TidyinRARReader *reader);
int tidyin_rar_next(TidyinRARReader *reader, const char **name, uint64_t *size, unsigned int *flags, bool *redirect);
int tidyin_rar_skip(TidyinRARReader *reader);
int tidyin_rar_read(TidyinRARReader *reader, TidyinRARConsumer consumer, void *context);
const char *tidyin_rar_missing_volume(const TidyinRARReader *reader);

#ifdef __cplusplus
}
#endif
