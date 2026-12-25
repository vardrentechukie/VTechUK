# Documentation

- [System design](design/system-design.md): the original design, with a list at the top of what changed when it was built.
- [Rostering](design/rostering.md): how the rota works, its rules and its limits.
- [Module blueprint](design/module-blueprint.md): what is built, what differs and what is next.
- [Going live](../infra/README.md)
- [Sign-in](auth/sign-in.md): how accounts, authenticator codes and sessions work, and what to do when someone is locked out.
- Emails: every email is a `Letter` (`src/domain/letter.ts`), which holds the one design and its plain-text twin. Leave click tracking off in Resend, because it would rewrite password links.
