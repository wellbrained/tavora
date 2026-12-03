tags: storage-guard
# Modules keep their data when they show lots of pictures

- A module that loads many pictures, like map tiles, no longer loses what it saved in its own storage. Only what it keeps counts toward its limit, not the pictures Tavora caches for it.
- Many small files no longer count as over the limit on their own.
