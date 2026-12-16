/* Create a blank project: npm run seed:blank -- "Organization Campaign" */
import { createProject } from "../server/projects.ts";

const name = process.argv.slice(2).join(" ").trim() || "New Instagive";
createProject(name)
  .then((p) => console.log(`Created “${p.name}” → projects/${p.slug}`))
  .catch((e) => { console.error(e.message || e); process.exit(1); });
