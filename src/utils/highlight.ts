// Lightweight, line-based syntax highlighting for diffs.
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import dart from "highlight.js/lib/languages/dart";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import lua from "highlight.js/lib/languages/lua";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { basename, extension } from "./path";

const LANGS: Record<string, unknown> = {
  bash, c, cpp, csharp, css, dart, diff, dockerfile, go, ini, java, javascript, json, kotlin, lua, makefile,
  markdown, php, python, ruby, rust, scss, sql, swift, typescript, xml, yaml,
};
for (const [name, lang] of Object.entries(LANGS)) {
  hljs.registerLanguage(name, lang as Parameters<typeof hljs.registerLanguage>[1]);
}

const BY_EXTENSION: Record<string, string> = {
  sh: "bash", bash: "bash", zsh: "bash", fish: "bash",
  c: "c", h: "c", cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp",
  cs: "csharp", css: "css", scss: "scss", sass: "scss", less: "scss",
  dart: "dart", diff: "diff", patch: "diff", go: "go",
  ini: "ini", toml: "ini", cfg: "ini", conf: "ini", properties: "ini", editorconfig: "ini",
  java: "java", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
  json: "json", jsonc: "json", json5: "json", kt: "kotlin", kts: "kotlin", gradle: "kotlin", lua: "lua",
  md: "markdown", markdown: "markdown", php: "php", py: "python", pyi: "python", rb: "ruby",
  rs: "rust", sql: "sql", swift: "swift", ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  html: "xml", htm: "xml", xml: "xml", svg: "xml", vue: "xml", svelte: "xml", xaml: "xml", plist: "xml",
  yml: "yaml", yaml: "yaml",
};

const BY_NAME: Record<string, string> = {
  dockerfile: "dockerfile", makefile: "makefile", gnumakefile: "makefile", "cmakelists.txt": "makefile",
  gemfile: "ruby", rakefile: "ruby", ".bashrc": "bash", ".zshrc": "bash", ".gitconfig": "ini",
};

export function languageFor(path: string): string | null {
  const name = basename(path).toLowerCase();
  return BY_NAME[name] ?? BY_EXTENSION[extension(path)] ?? null;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Highlight each line independently; returns escaped HTML per line. */
export function highlightLines(lines: string[], path: string | null): string[] {
  const lang = path ? languageFor(path) : null;
  if (!lang) return lines.map(escapeHtml);
  return lines.map((line) => {
    if (line.length > 2000) return escapeHtml(line);
    try {
      return hljs.highlight(line, { language: lang, ignoreIllegals: true }).value;
    } catch {
      return escapeHtml(line);
    }
  });
}

export { escapeHtml };
