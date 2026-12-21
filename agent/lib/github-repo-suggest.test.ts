import assert from "node:assert/strict";
import test from "node:test";
import {
  editDistance,
  parseGithubRepoUrl,
  suggestGithubRepo,
} from "./github-repo-suggest.ts";

const repo = (owner: string, name = "dotwave") => ({
  owner: { login: owner },
  name,
  html_url: `https://github.com/${owner}/${name}`,
});

const jsonResponse = (payload: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );

await test("parseGithubRepoUrl принимает только ссылку на репозиторий GitHub", () => {
  assert.deepEqual(parseGithubRepoUrl("https://github.com/x4rto0o/dotwave"), {
    owner: "x4rto0o",
    repo: "dotwave",
  });
  assert.deepEqual(
    parseGithubRepoUrl("https://www.github.com/x4rto0o/dotwave.git?tab=readme"),
    { owner: "x4rto0o", repo: "dotwave" },
  );
  assert.equal(parseGithubRepoUrl("https://github.com/search?q=dotwave"), null);
  assert.equal(parseGithubRepoUrl("https://github.com/x4rto0o"), null);
  assert.equal(parseGithubRepoUrl("https://example.com/a/b"), null);
  assert.equal(parseGithubRepoUrl("not a url"), null);
});

await test("editDistance считает замену, вставку и удаление", () => {
  assert.equal(editDistance("x4rtooo", "x4rto0o"), 1);
  assert.equal(editDistance("x4rt00", "x4rto0o"), 2);
  assert.equal(editDistance("dotwave", "dotwave"), 0);
  assert.equal(editDistance("", "abc"), 3);
});

await test("suggestGithubRepo находит x4rto0o/dotwave для OCR-вариантов владельца", async () => {
  const urls: string[] = [];
  const fakeFetch = ((input: string | URL | Request) => {
    urls.push(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    return jsonResponse({
      items: [
        repo("radiofun", "dotwave"),
        repo("Saganaki22", "ComfyUI-dotWaveform"),
        repo("x4rto0o", "dotwave"),
        repo("x4rto0o", "other"),
        repo("pradiza", "dotwave"),
      ],
    });
  }) as typeof fetch;
  for (const owner of ["x4rtooo", "x4rt00", "x4rt0o"]) {
    assert.deepEqual(
      await suggestGithubRepo(`https://github.com/${owner}/dotwave`, {
        fetchImpl: fakeFetch,
      }),
      {
        fullName: "x4rto0o/dotwave",
        url: "https://github.com/x4rto0o/dotwave",
      },
      owner,
    );
  }
  assert.equal(urls.length, 3);
  assert.equal(new URL(urls[0]).searchParams.get("q"), "dotwave in:name");
});

await test("suggestGithubRepo молчит при чужом владельце, ничьей и сбое поиска", async () => {
  const respond = (items: unknown[]) =>
    (() => jsonResponse({ items })) as typeof fetch;

  assert.equal(
    await suggestGithubRepo("https://github.com/unrelated-owner/dotwave", {
      fetchImpl: respond([repo("radiofun"), repo("x4rto0o")]),
    }),
    null,
  );
  assert.equal(
    await suggestGithubRepo("https://github.com/x4rtooo/dotwave", {
      fetchImpl: respond([repo("x4rto0o"), repo("x4rtooa")]),
    }),
    null,
    "два равноблизких владельца — не угадываем",
  );
  assert.equal(
    await suggestGithubRepo("https://github.com/x4rt00/dotwave", {
      fetchImpl: () => jsonResponse({ message: "no" }, 403),
    }),
    null,
  );
  assert.equal(
    await suggestGithubRepo("https://github.com/x4rt00/dotwave", {
      fetchImpl: () => Promise.reject(new Error("boom")),
    }),
    null,
  );
});

await test("suggestGithubRepo не ходит в сеть для не-GitHub-ссылки", async () => {
  let calls = 0;
  const result = await suggestGithubRepo("https://example.com/a/b", {
    fetchImpl: () => {
      calls += 1;
      return jsonResponse({});
    },
  });
  assert.equal(result, null);
  assert.equal(calls, 0);
});
