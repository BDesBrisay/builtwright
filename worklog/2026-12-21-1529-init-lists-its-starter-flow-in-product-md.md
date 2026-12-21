# init lists its starter flow in PRODUCT.md

_2026-12-21 15:29 UTC on `studio`_

Right after init, PRODUCT.md's Behavior section said 'No flows yet.' though init had just written flows/home.flow.ts. So a commit made straight after init failed check --ci ('The Behavior section of PRODUCT.md is out of date'), and the first real change's behavior diff listed the starter flow as New. init now reads the starter flow's title, description and checks from its template and writes them into the Behavior section, exactly as check renders them. New flow cli/init-behavior; prove fails on the old code. Found by setting up a fresh Vite React app as a new user. Left: when init runs where flows/ already exists and PRODUCT.md has no Behavior section, it still writes 'No flows yet.' (check fixes it locally).
