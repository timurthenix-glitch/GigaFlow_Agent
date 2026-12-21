// Подсказка при 404 на ссылке GitHub. OCR и люди путают 0/o и 1/l в имени владельца,
// поэтому web_fetch после 404 ищет репозиторий с тем же именем и близким владельцем
// через публичный GitHub Search API (без ключа). Ошибка поиска никогда не ломает web_fetch.

export type GithubRepoRef = { owner: string; repo: string };
export type GithubRepoSuggestion = { fullName: string; url: string };

// Служебные корни github.com, у которых путь не является владельцем/репозиторием.
const RESERVED_OWNERS = new Set([
  "about",
  "account",
  "apps",
  "collections",
  "contact",
  "customer-stories",
  "dashboard",
  "enterprise",
  "events",
  "explore",
  "features",
  "github",
  "issues",
  "join",
  "login",
  "marketplace",
  "new",
  "notifications",
  "orgs",
  "pricing",
  "pulls",
  "readme",
  "search",
  "security",
  "sessions",
  "settings",
  "signup",
  "sponsors",
  "team",
  "topics",
  "trending",
  "users",
  "watching",
]);
const SAFE_PART = /^[A-Za-z0-9_.-]{1,100}$/u;

export function parseGithubRepoUrl(input: string): GithubRepoRef | null {
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") return null;
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  let owner: string;
  let repo: string;
  try {
    owner = decodeURIComponent(parts[0]);
    repo = decodeURIComponent(parts[1]).replace(/\.git$/iu, "");
  } catch {
    return null;
  }
  if (
    !SAFE_PART.test(owner) ||
    !SAFE_PART.test(repo) ||
    RESERVED_OWNERS.has(owner.toLowerCase())
  )
    return null;
  return { owner, repo };
}

/** Расстояние Левенштейна по уже нормализованным строкам. */
export function editDistance(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return previous[b.length];
}

function closeOwner(typed: string, candidate: string): number | null {
  const a = typed.toLowerCase();
  const b = candidate.toLowerCase();
  // Допускаем только «почти тот же» ник: до 40% символов (минимум один).
  const limit = Math.max(1, Math.ceil(Math.max(a.length, b.length) * 0.4));
  const distance = editDistance(a, b);
  return distance <= limit ? distance : null;
}

/**
 * Ищет вероятно задуманный репозиторий по 404-ссылка вида github.com/<owner>/<repo>.
 * Возвращает null, если ссылка не GitHub-репозиторий, поиск не удался или уверенного
 * совпадения нет. Не бросает.
 */
export async function suggestGithubRepo(
  input: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<GithubRepoSuggestion | null> {
  const ref = parseGithubRepoUrl(input);
  if (!ref) return null;
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const endpoint = new URL("https://api.github.com/search/repositories");
    endpoint.searchParams.set("q", `${ref.repo} in:name`);
    endpoint.searchParams.set("per_page", "50");
    const res = await fetchImpl(endpoint.href, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "iva-web-fetch",
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? 6000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { items?: unknown };
    if (!Array.isArray(body.items)) return null;
    const candidates: Array<{
      fullName: string;
      url: string;
      distance: number;
    }> = [];
    for (const item of body.items) {
      if (typeof item !== "object" || item === null) continue;
      const record = item as { owner?: { login?: unknown }; name?: unknown };
      const owner =
        typeof record.owner?.login === "string" ? record.owner.login : "";
      const name = typeof record.name === "string" ? record.name : "";
      if (
        !SAFE_PART.test(owner) ||
        !SAFE_PART.test(name) ||
        name.toLowerCase() !== ref.repo.toLowerCase()
      )
        continue;
      const distance = closeOwner(ref.owner, owner);
      if (distance === null) continue;
      candidates.push({
        fullName: `${owner}/${name}`,
        url: `https://github.com/${owner}/${name}`,
        distance,
      });
    }
    candidates.sort((x, y) => x.distance - y.distance);
    const best = candidates[0];
    const next = candidates[1];
    if (!best) return null;
    // Ничья среди ближайших — не угадываем: подсказка должна быть однозначной.
    if (
      next &&
      next.distance === best.distance &&
      next.fullName !== best.fullName
    )
      return null;
    return { fullName: best.fullName, url: best.url };
  } catch {
    return null;
  }
}
