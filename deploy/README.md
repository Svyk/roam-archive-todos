# Roam Archive TODOs

Depot-ready port of the graph-resident automation from block `U4jLXMrmf`. When newly entered text contains `[[Page Name]] #archive`, the extension marks TODO markers in that page's descendant blocks as DONE. Queries remain bounded to the named page's descendant chain.

Enable Roam Depot developer mode and load `https://svyk.github.io/roam-archive-todos`. Install once per client; pushes to `main` update the GitHub Pages bundle. Settings expose the legacy debounce and compatibility delays. Unload disconnects the observer, cancels every owned timer, removes commands, and clears owned globals.

Run `./build.sh` or `npm run check`. MIT licensed.
