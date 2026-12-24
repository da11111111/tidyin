"""Prints the App Store Connect key as a well formed PEM file.

A key pasted into a web form can lose its line breaks or gain Windows ones. The value is never
printed in an error message.
"""
import base64
import binascii
import os
import re
import sys

NAME = 'APP_STORE_CONNECT_PRIVATE_KEY'


def pem(value):
    body = re.sub(r'-----[A-Z ]+-----|\\[rn]|\s', '', value)
    try:
        der = base64.b64decode(body, validate=True)
    except binascii.Error:
        raise ValueError(f'{NAME} is not the text of a .p8 file')
    # A key file holds one DER sequence whose second and third bytes say how long it is.
    short = len(der) > 2 and der[1] < 128 and len(der) == der[1] + 2
    long = len(der) > 3 and der[1] == 0x81 and len(der) == der[2] + 3
    if not der.startswith(b'\x30') or not (short or long):
        raise ValueError(f'{NAME} is not the text of a .p8 file, or part of it is missing')
    lines = '\n'.join(body[start:start + 64] for start in range(0, len(body), 64))
    return f'-----BEGIN PRIVATE KEY-----\n{lines}\n-----END PRIVATE KEY-----\n'


if __name__ == '__main__':
    try:
        text = pem(os.environ.get(NAME, ''))
    except ValueError as error:
        sys.exit(str(error))
    if '--check' not in sys.argv:
        sys.stdout.write(text)
