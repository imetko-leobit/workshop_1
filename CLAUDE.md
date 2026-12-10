# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

LeoHR is an internal web app for HR staff (employee records, promotions, onboarding, activities).
**Frontend:** Angular 21 (`leohr.client/`). **Backend:** ASP.NET Core Web API, .NET 10 / C# 14 (`LeoHR.Server/`).
The user base is tiny — a single company's HR team. **Don't over-engineer:** no high-load caching, no
premature abstraction. Simple, readable code wins.

## Commands

### Full stack (local dev)

```bash
docker-compose up -d          # Postgres (5432) + pgAdmin (8080) for the LeoHR DB
```

Then either open `LeoHR.slnx` in Visual Studio and press F5 (starts backend + Angular dev server + browser),
or run the two sides manually:

```bash
cd LeoHR.Server && dotnet run --launch-profile Test    # backend on https://localhost:7019
cd leohr.client && npm start                            # frontend on https://localhost:5002
```

The Angular dev server proxies `/api` to the backend, `/connect/*` to the identity server, and `/v1` to
TimeTracking (`src/proxy.conf.js`). Run alone (no backend env vars) it proxies `/api` to the deployed test API.

### Backend (`LeoHR.Server/`)

```bash
dotnet build LeoHR.Server/LeoHR.Server.csproj
dotnet format LeoHR.Server/LeoHR.Server.csproj --verify-no-changes --severity warn   # CI enforces this
dotnet ef migrations add <Name> --project LeoHR.Server                               # EF is design-time via LeoHrDbContextFactory
```

Migrations are applied automatically on startup (`db.Database.MigrateAsync()` in `Program.cs`), which also
seeds reference data via `LeoHrSeeder`. `<TreatWarningsAsErrors>`-style analysis is on
(`CodeAnalysisTreatWarningsAsErrors`, `EnforceCodeStyleInBuild`) — a warning fails the build.

### Frontend (`leohr.client/`)

```bash
npm install                       # CI uses: npm ci --legacy-peer-deps
npm run lint                      # angular-eslint; template prefer-control-flow is an ERROR
npm run format:check              # prettier (npm run format to fix)
npm run build                     # prod build; add -- --configuration=test for the Test build
npm test                          # Angular @angular/build:unit-test runner (*.spec.ts under src/)
```

A husky `pre-commit` hook runs `lint-staged` (prettier + `eslint --fix` on staged files).

Backend integration tests are in `LeoHR.Server.IntegrationTests/` (xUnit): `dotnet test LeoHR.Server.IntegrationTests`.
Postgres comes from Testcontainers, so Docker must be running, or set `LEOHR_TEST_CONNECTION_STRING`.
End-to-end Playwright tests are in `e2e/` (see `e2e/README.md`).

## Big-picture architecture

### Two databases, one read-only

| Context | DB | Access |
|---|---|---|
| `LeoHrDbContext` | PostgreSQL (local Docker in dev) | read/write, `UseSnakeCaseNamingConvention`, EF migrations |
| `TimeTrackingDbContext` | external SQL Server (`leobit.database.windows.net`) | **read-only** — `SaveChanges` throws; `NoTracking`; source of employee/time data; needs VPN |

Enum columns use `HasConversion<string>()`, so adding a new enum value (e.g. a Technology track) needs no
migration — see `LeoHR.Server/README.md`.

`LeoHrDbContext.SaveChangesAsync` auto-populates audit fields for entities inheriting `BaseAuditableEntity`
(`CreatedAt/CreatedById/UpdatedAt/UpdatedBy`) — never set these by hand.

### Config & secrets

`appsettings.{Environment}.json` is committed (logging, identity authority, the local LeoHR connection string).
`secrets.{Environment}.json` is **gitignored** and holds the TimeTracking connection string; it is loaded by
`Program.cs` and, at design time, by `LeoHrDbContextFactory`. Copy `secrets.template.json` to
`secrets.Test.json` / `secrets.Production.json`. Environments: **Test** (local dev and the test server) and
**Production**.

### Auth

OIDC against Leobit IdentityServer (`test.identity.leobit.co` / `identity.leobit.co`). Client uses
`angular-oauth2-oidc`; server uses JwtBearer (`AddLeoHRAuthentication`). Policies live in
`Shared/Extensions/Authentication/Policies.cs`; name one with `[Authorize(Policy = nameof(Policies.X))]`.
"The employee themself or a manager" is `[OwnerOrManager]` (`ReadOnly = true` on reads).

### Backend — Vertical Slice Architecture

One folder per feature under `Features/`, one service per feature (methods, not handler classes), thin
controllers, DTO validation via `DataAnnotations`. Slices never reference each other — see rule 3 below
and `LeoHR.Server/README.md`.

Services return `Result`/`Result<T>` (FluentResults, rule 6 below), and controllers call `.ToActionResult()` from
`Shared/Extensions/ResultExtensions.cs`.

### Frontend structure

- **NgModule-based**, not standalone (`angular.json` schematics set `standalone: false`; components declare
  `standalone: false` explicitly). This overrides the "standalone always" guidance in the
  `angular21-best-practices` skill — do **not** convert this project to standalone components.
- Feature folders under `src/app/<feature>/` with `components/`, `services/`, `models/`, and a
  `<feature>.module.ts` + `<feature>-routing.module.ts`. App-wide singletons in `src/app/core/`
  (auth, guards, strategies). Reusable UI in `src/app/shared/`.
- Modern Angular idioms still apply: `inject()`, `signal()`/`computed()`, `ChangeDetectionStrategy.OnPush`,
  `takeUntilDestroyed`, RxJS streams over imperative component code, and built-in control flow
  (`@if`/`@for`/`@switch`/`@empty`) — `*ngIf`/`*ngFor` are lint errors and `CommonModule` should not be imported.
- Signal-based component APIs: `input()`, `output()`, `model()` instead of `@Input()`/`@Output()`/`@Input() set`;
  `computed()` for derived state, `effect()` only when a side effect is unavoidable.
- Another feature module's service is called only to read; changes go through the owning feature.
- Styling: Tailwind v4 utilities directly in templates; colors as CSS variables in `:root` (`styles.css`);
  component CSS only when unavoidable, scoped to the file that uses it.

### Deployment (GitLab CI, `.gitlab-ci.yml`)

`develop` → build + deploy to Test (automatic). `master` → build + deploy to Production (manual gate).
`dotnet publish` runs the Angular build itself (via the `.esproj` project reference) and emits the SPA into
`wwwroot/`, so a single ASP.NET process serves both the SPA and `/api`, reverse-proxied by Nginx on EC2.
CI fails the build on `dotnet format --verify-no-changes`.

The `integration-test` job runs on merge requests, `develop` and `master`. The Production deploy waits for it,
the Test deploy doesn't: the merge request is the gate there. It has no `retry:`, so a flaky test isn't hidden.
It uses a Postgres service: Docker-in-Docker or a mounted Docker socket would need a runner admin change and give
every job control of the host.

---

# LeoHR — Architecture Rules

Backend follows **Vertical Slice Architecture (VSA)** with plain controllers and **one service per feature**. No MediatR, no FluentValidation (use `DataAnnotations`), no CQRS, no per-use-case handler classes, no repository pattern.

See `LeoHR.Server/README.md` for the full guide and rationale.

Before changing carried-over activities, manager emails, the Employee API cache, onboarding flow warnings or
integration events, read the matching section of `LeoHR.Server/README.md`.

## Folder layout

```
LeoHR.Server/
  Features/<FeatureName>/        ← one folder per business feature
    <FeatureName>Controller.cs    ← thin controller, one action per use case
    I<FeatureName>Service.cs      ← service interface
    <FeatureName>Service.cs       ← service impl, many methods
    Dto/                          ← feature-specific DTOs
  Shared/                         ← everything cross-feature: shared services (DbContexts, auth, email, toggles) AND passive types (DTOs, enums, constants)
  Models/Entities/                ← EF Core entities (shared across slices)
  Program.cs
```

## Rules

1. **One feature = one folder** under `Features/`: controller, `I<Feature>Service`, `<Feature>Service`, `Dto/`. A new use case is a new method on that service, not a new class.
2. **Thin controllers:** one action = one service call, no business logic. Validate DTOs with `DataAnnotations`.
3. **Slices never reference each other** — not directly, and not through a `Shared/` interface resolved to another slice's main service.
   - Read another slice's tables straight from `LeoHrDbContext` (`.AsNoTracking()` unless attached to an entity you save).
   - Write only your own entities. A write to another slice goes through a `Shared/` interface on a dedicated `<Purpose>Service` in the owning slice (e.g. `IPromotionActivities` → `PromotionActivitiesService`); wrap both saves in a transaction when they must land together.
   - Fix a violation in the MR that meets it.
4. **`Shared/`** holds cross-cutting infra (DbContexts, email, auth, Employee API) and types used by 2+ slices. Entities live in `Models/Entities/`.
5. **Register in `Program.cs`** as `AddScoped<IXxx, XxxService>()`. Never forward a `Shared/` interface with `GetRequiredService<…Service>()`.
6. **Results, not exceptions:** services return `Result`/`Result<T>`; controllers call `.ToActionResult()`.
   A duplicate resource is `DuplicateResourceError` (409); any other broken business rule is `BusinessRuleError`
   (400). Don't add another error class for 409. `OverallActiveSubmittedOnce` and `AlreadyCompletedInLevel` look like
   duplicates but are business rules: they stay 400.
7. **Audited entities inherit `BaseAuditableEntity`**; never set its fields by hand.
8. **Comments:** one line for a non-obvious *why*. Never describe UI behaviour.
9. **HR-editable seed data** goes in raw SQL in a migration's `Up()`, not `HasData` (a later seed change overwrites HR's edits). `HasData` is only for read-only lists.
10. **API dates:** a moment in time is a UTC `DateTime` (ISO 8601 with `Z`), which the client converts to local time;
    a calendar day is a `DateOnly` (`yyyy-MM-dd`). A server filter or count relative to today takes the browser's
    local date as `today=yyyy-MM-dd` and uses the server's UTC date only when it is missing, so it agrees with the
    status pills computed in the browser. Outdated, don't copy: `PlannedActivityDto.PlannedAt`, `LevelStartDate` and
    `EmployeeHistoryEventDto.Date` send a day as a `DateTime`.
11. **Page only lists that keep growing** (promotions, employees): take a filter model derived from `BaseFilterModel`
    (`PageNumber`, `PageSize`) `[FromQuery]` and return `PagedResult<T>` (`Shared/Models/Filter/`). A list that stays
    small is returned as a plain `List<T>`.
12. **Employee data is personal data (GDPR):** never log names or emails and never put them in error messages. Treat
    logging, exports and new endpoints as sensitive, and flag any change that widens who can see the data. Existing
    violations, don't copy: recipient addresses logged in `SmtpHttpClient`, the full name in the duplicate-promotion
    error in `PromotionsService`.
13. **A .NET major upgrade includes EF Core:** move `Npgsql.EntityFrameworkCore.PostgreSQL`, `EFCore.NamingConventions`
    and `Microsoft.EntityFrameworkCore.Tools` to the matching major in the same change, with Tools on the EF Core
    version. A newer C# than EF Core can break queries at run time with no build warning.
