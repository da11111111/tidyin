import base64
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('store_key', Path(__file__).with_name('ios-store-key.py'))
store_key = importlib.util.module_from_spec(spec)
spec.loader.exec_module(store_key)

# Not a key: only the outer shape of one.
BODY = base64.b64encode(bytes([0x30, 0x81, 135]) + bytes(range(135))).decode()
HEAD, TAIL = '-----BEGIN PRIVATE KEY-----', '-----END PRIVATE KEY-----'
LINES = [BODY[start:start + 64] for start in range(0, len(BODY), 64)]
GOOD = '\n'.join([HEAD, *LINES, TAIL]) + '\n'


class StoreKey(unittest.TestCase):
    def test_a_pasted_key_is_written_the_same_however_its_lines_broke(self):
        for value in [GOOD, GOOD.replace('\n', '\r\n'), GOOD.replace('\n', ' '), GOOD.replace('\n', ''),
                      GOOD.replace('\n', '\\n'), BODY]:
            self.assertEqual(store_key.pem(value), GOOD)

    def test_something_else_is_refused_without_being_repeated(self):
        for value in ['', 'ABCDE12345', HEAD + TAIL, '\n'.join([HEAD, *LINES[:-1], TAIL])]:
            with self.assertRaises(ValueError) as refused:
                store_key.pem(value)
            self.assertIn('APP_STORE_CONNECT_PRIVATE_KEY', str(refused.exception))
            if value:
                self.assertNotIn(value, str(refused.exception))


if __name__ == '__main__':
    unittest.main()
