# Contributing

Thank you for helping. Please read `AGENTS.md` first: it holds the rules for people and coding agents alike, above all that **no personal information is ever committed**.

## Licences of your contribution

- **Code and documentation** you contribute are released under the [MIT licence](LICENSE).
- **Map data** you contribute (improvements to buildings, roads, places, addresses beyond the swisstopo base) is released under the ODbL, with its contents under the DbCL, as described in [LICENSE-DATA.md](LICENSE-DATA.md).

## What you confirm

By contributing, you confirm that:

- the work is your own, or comes from a source whose licence allows this one (for example swisstopo open data with the credit, or OpenStreetMap data under its ODbL with the credit);
- you did not use Google Street View, Google Photorealistic 3D Tiles or any other source whose terms forbid it;
- the contribution contains no data about a private house or person: no floor plans, measurements, photos, names, addresses or coordinates of a private home;
- you have the right to license it as stated above.

## Sign-off

Add a sign-off line to each commit (`git commit -s`):

```text
Signed-off-by: Your Name <you@example.com>
```

It means you agree to the [Developer Certificate of Origin 1.1](https://developercertificate.org/) and to the licence terms above for that commit. This is not legal advice.

## Workflow

- Conventional Commits with an all-lowercase subject: `type(scope): short subject`.
- `npm run check` must pass.
- One topic per commit; do not push to `main` directly.
