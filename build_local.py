#!/usr/bin/env python3
"""Builds grepobot-pro.local.user.js: one Tampermonkey script that contains the core and every module.
Nothing is downloaded from any server. Usage: python3 build_local.py <public dir> <output file>"""
import json, sys, os

pub, out = sys.argv[1], sys.argv[2]
update_url = sys.argv[3] if len(sys.argv) > 3 else ''   # optional: where Tampermonkey checks for new versions
manifest = json.load(open(os.path.join(pub, 'gpb/manifest.json'), encoding='utf-8'))
version = manifest['version']
manifest['version'] = version + ' (local)'
files = {'/gpb/manifest.json': json.dumps(manifest, indent=2)}
for m in manifest['modules']:
    files['/gpb/modules/%s.js' % m['id']] = open(os.path.join(pub, 'gpb/modules/%s.js' % m['id']), encoding='utf-8').read()
core = open(os.path.join(pub, 'boot.js'), encoding='utf-8').read()

payload = 'window._GPB_LOCAL = { files: ' + json.dumps(files, ensure_ascii=False) + ' };\n' + core

header = f"""// ==UserScript==
// @name         GrepoBot Pro (local)
// @author       GrepoBot Pro
// @description  Grepolis automation bot - single-file local build, no server needed
// @version      {version}
// @match        http://*.grepolis.com/game/*
// @match        https://*.grepolis.com/game/*
// @grant        none
// @run-at       document-start
""" + (f"""// @updateURL    {update_url}
// @downloadURL  {update_url}
""" if update_url else "") + """// ==/UserScript==
"""
body = """
(function () {
    'use strict';
    var root = document.documentElement;
    if (root && root.getAttribute('data-gpb-loader') === '1') return;   // another GrepoBot loader already ran on this page
    if (root) root.setAttribute('data-gpb-loader', '1');

    // The whole bot (core + modules), injected into the page so it can use the game's objects
    var CODE = %s;

    function inject() {
        var url = URL.createObjectURL(new Blob([CODE], { type: 'application/javascript' }));
        var s = document.createElement('script');
        s.src = url;
        s.onload = function () { URL.revokeObjectURL(url); };
        (document.head || document.documentElement).appendChild(s);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', inject);
    else inject();
})();
""" % json.dumps(payload, ensure_ascii=False)

open(out, 'w', encoding='utf-8').write(header + body)
print(f'built {out}: version {version}, {len(files) - 1} modules, {os.path.getsize(out) // 1024} KB')
