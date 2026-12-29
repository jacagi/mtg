"""Build only the scanner assets, with pinned npm SHA-512 integrity values.

No npm install, lifecycle scripts or tar extraction. An offline archive directory
may be supplied as a second argument for local verification.
"""
import base64
import hashlib
import io
import sys
import tarfile
import urllib.request
from pathlib import Path

PACKAGES = {
    'tesseract.js/-/tesseract.js-6.0.1.tgz': '/sPvMvrCtgxnNRCjbTYbr7BRu0yfWDsMZQ2a/T5aN/L1t8wUQN6tTWv6p6FwzpoEBA0jrN2UD2SX4QQFRdoDbA==',
    'tesseract.js-core/-/tesseract.js-core-6.0.0.tgz': '1Qncm/9oKM7xgrQXZXNB+NRh19qiXGhxlrR8EwFbK5SaUbPZnS5OMtP/ghtqfd23hsr1ZvZbZjeuAGcMxd/ooA==',
    '@tesseract.js-data/eng/-/eng-1.0.0.tgz': 'mbTumm6KQPUHyzTPQaF3ObXYnx0SqqfV2nabqFVQBwD6Kl7PhGSLSzOlfFTWy0P3BjghaSKA2W9GB19Jk+ZcTg==',
}

FILES = {
    'tesseract.js-6.0.1.tgz': {
        'dist/worker.min.js': 'worker.min.js',
        'dist/worker.min.js.LICENSE.txt': 'worker.min.js.LICENSE.txt',
        'LICENSE.md': 'tesseract-license.txt',
    },
    'tesseract.js-core-6.0.0.tgz': {
        'tesseract-core-lstm.wasm.js': 'core.js',
        'LICENSE': 'core-license.txt',
    },
    'eng-1.0.0.tgz': {'4.0.0_best_int/eng.traineddata.gz': 'eng.traineddata.gz'},
}


def prepare(site, archives=None):
    out = site / 'ocr' / '6.0.1'
    out.mkdir(parents=True, exist_ok=True)
    for path, checksum in PACKAGES.items():
        name = path.split('/')[-1]
        if archives:
            data = (archives / name).read_bytes()
        else:
            with urllib.request.urlopen('https://registry.npmjs.org/' + path, timeout=60) as response:
                data = response.read(32 * 1024 * 1024)
        if hashlib.sha512(data).digest() != base64.b64decode(checksum):
            raise ValueError('Integrity check failed for ' + name)
        with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
            for src, dest in FILES[name].items():
                member = archive.getmember('package/' + src)
                if not member.isfile():
                    raise ValueError('Unexpected member ' + src)
                (out / dest).write_bytes(archive.extractfile(member).read())
    (out / 'sources.txt').write_text(
        'Tesseract.js worker and core (Apache 2.0), English tessdata (Apache 2.0)\n'
        'https://github.com/tesseract-ocr/tessdata_fast\n'
        'English npm packaging by Balearica (MIT)\n' +
        ''.join('https://registry.npmjs.org/' + key + '\n' for key in PACKAGES), encoding='utf-8')


if __name__ == '__main__':
    prepare(Path(sys.argv[1]), Path(sys.argv[2]) if len(sys.argv) > 2 else None)
