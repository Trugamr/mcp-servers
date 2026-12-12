---
"@trugamr/sonarr": minor
"@trugamr/radarr": minor
---

Move to Effect 4. The `./effect` entry point builds on `effect@4` (which absorbs `@effect/platform`), so a consumer needs `effect@^4` too. The `Sonarr` / `Radarr` service is a `Context.Service`, schemas are Effect 4 `Schema`s, and the service methods, layers, and tagged errors keep their names and shapes.
