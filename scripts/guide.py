"""Собирает инструкцию для Google Диска: docs/guide.md + версия кода + журнал изменений из git.
Запуск: python3 scripts/guide.py <файл-результат.md>"""
import collections, subprocess, sys

sha = subprocess.check_output(['git', 'log', '-1', '--format=%h']).decode().strip()
date = subprocess.check_output(['git', 'log', '-1', '--format=%ad', '--date=short']).decode().strip()
log = subprocess.check_output(['git', 'log', '--format=%ad|%s', '--date=short']).decode().strip().splitlines()
by = collections.OrderedDict()
for line in log:
    d, s = line.split('|', 1)
    if s != 'Initial commit':
        by.setdefault(d, []).append(s)
ru = lambda d: '.'.join(reversed(d.split('-')))
changelog = '\n'.join(f'### {ru(d)}\n\n' + '\n'.join(f'* {s}' for s in v) + '\n' for d, v in by.items())
text = open('docs/guide.md').read().replace('{{VERSION}}', f'{sha} от {ru(date)}').replace('{{CHANGELOG}}', changelog)
open(sys.argv[1], 'w').write(text)
print(sha, date)
