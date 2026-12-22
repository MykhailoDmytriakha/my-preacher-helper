#!/usr/bin/env python3
'''Compile the word families read over the Bible (bible-read-families/*.txt) into lexeme numbers of the word-form assets.'''
import hashlib
import json
from pathlib import Path

FRONTEND = Path(__file__).resolve().parents[1]
DATA = FRONTEND / 'app/utils/bibleSearch/wordFormsData'


def read(language, ids):
    families, apart, here = [], [], 'families'
    for line in (FRONTEND / f'scripts/bible-read-families/{language}.txt').read_text(encoding='utf-8').splitlines():
        if line.startswith('#'):
            here = 'apart' if line == '# apart' else here
        elif line and here == 'apart':
            # A word the dictionary of forms does not have is linked with nothing: there is nothing to part.
            apart.append([[ids[word] for word in side.split() if word in ids] for side in line.split(' | ')])
        elif line:
            families.append(sorted(ids[word] for word in line.split()))
    home = [word for family in families for word in family]
    if len(home) != len(set(home)):
        raise SystemExit(f'{language}: a word stands in two families')
    return {'families': sorted(families), 'apart': apart}


def main():
    assets = json.loads((DATA / 'assets.json').read_bytes())['languages']
    compiled = {}
    for language in ('ru', 'uk'):
        payload = (FRONTEND / 'public/bible-word-forms' / assets[language]['file']).read_bytes()
        if hashlib.sha256(payload).hexdigest() != assets[language]['sha256']:
            raise SystemExit(f'Word-form asset checksum mismatch: {language}')
        ids = {entry[0]: number for number, entry in enumerate(json.loads(payload)['entries'])}
        compiled[language] = {'wordFormsSha256': assets[language]['sha256'], **read(language, ids)}
        print(language, len(compiled[language]['families']), 'families')
    (DATA / 'readFamilies.json').write_text(json.dumps(compiled, separators=(',', ':')) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
