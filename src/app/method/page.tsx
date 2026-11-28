import fs from "node:fs";
import path from "node:path";
import { marked } from "marked";

export const dynamic = "force-static"; // README is read at build time and rendered in-app

export default function Method() {
  const md = fs.readFileSync(path.join(process.cwd(), "README.md"), "utf8");
  const html = marked.parse(md, { async: false }) as string;
  return (
    <div className="mx-auto max-w-[920px]">
      <div className="mb-3 flex items-center justify-between">
        <span className="lbl">README / Method — the same file as README.md in the repository</span>
        <a className="text-xs text-slate underline" href="https://github.com/prabhatiitb/campusfest-growth-center#readme" target="_blank" rel="noreferrer">View on GitHub</a>
      </div>
      <article className="md rounded-xl border border-line bg-white p-6" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
