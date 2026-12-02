"""Remove the gold "Ideation Challenge" links from the whole site.

WHY (owner, 2026-12-02): the challenge closed on 1 Dec 2026. The page
/challenge/ stays online (closed state, entrants follow their status), but
from 1 Jan 2027 it is no longer promoted: the gold pill in every top bar and
footer, and the gold card on /links, go away. Run automatically by
.github/workflows/challenge-sunset.yml; safe to run again (no-op once done).

Works on every .html file (English sources, the /de /fa /tr /it /es copies
and the generated event/job pages), and on the templates events/event.html +
jobs/job.html so the 3-hourly SEO build does not bring the links back.
The .gold CSS rules stay; they simply match nothing any more.
"""
import os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# WHY comment that sat above the nav pill.
WHY_LINE = re.compile(r'^[ \t]*<!-- WHY: Creator/Ideation Challenge launched[^\n]*?-->[ \t]*\r?\n', re.M)
# Nav pill on a line of its own (keeps the surrounding indentation tidy).
PILL_LINE = re.compile(r'^[ \t]*<a [^>]*class="gold"[^>]*>[^<]*</a>[ \t]*\r?\n', re.M)
# Footer link inline with the other footer links.
PILL_INLINE = re.compile(r'<a [^>]*class="gold"[^>]*>[^<]*</a>')
# /links page: the whole gold card list item.
LINKS_CARD = re.compile(r'[ \t]*<li>\s*(?:<!--[^>]*Ideation Challenge[^>]*-->\s*)?<a class="link gold"[\s\S]*?</a>\s*</li>[ \t]*\r?\n')


def clean(html):
    for rx in (WHY_LINE, PILL_LINE, PILL_INLINE, LINKS_CARD):
        html = rx.sub('', html)
    return html


def main():
    changed = 0
    for dirpath, dirnames, files in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if not d.startswith('.') and d != 'node_modules']
        for f in files:
            if not f.endswith('.html'):
                continue
            p = os.path.join(dirpath, f)
            with open(p, encoding='utf-8', newline='') as fh:
                old = fh.read()
            new = clean(old)
            if new != old:
                with open(p, 'w', encoding='utf-8', newline='') as fh:
                    fh.write(new)
                changed += 1
    print(f'{changed} files changed')
    # Anything left means a new markup variant: fail loudly instead of half-done.
    left = []
    for dirpath, dirnames, files in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if not d.startswith('.') and d != 'node_modules']
        for f in files:
            if f.endswith('.html'):
                p = os.path.join(dirpath, f)
                if re.search(r'class="(?:link )?gold"', open(p, encoding='utf-8').read()):
                    left.append(os.path.relpath(p, ROOT))
    if left:
        print('Still has a gold link:', *left, sep='\n  ')
        sys.exit(1)


if __name__ == '__main__':
    main()
