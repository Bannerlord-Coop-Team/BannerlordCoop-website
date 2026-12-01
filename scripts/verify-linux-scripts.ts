import { verifyPublishedScripts } from "./linux-scripts-lib";

const errors = verifyPublishedScripts();
if (errors.length) {
    for (const error of errors) console.error(error);
    process.exit(1);
}
console.log("Linux guide scripts match the content-tree manifest.");
