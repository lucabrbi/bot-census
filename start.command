#!/bin/zsh -l
# Double-click in Finder: starts Bot Census and opens it in the browser.
cd "${0:A:h}" && OPEN=1 node server.mjs
