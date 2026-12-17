import { get, sniff } from "./logo.js";

/**
 * The original formatted version of an email, for showing it the way the sender designed it.
 * Pictures attached inside the email (cid:) are put into the page. Pictures kept on the sender's
 * web server are only fetched when asked for, because loading them can tell the sender it was opened.
 * Whoever displays this must treat it as untrusted: no scripts, no forms.
 */
const MAX_HTML = 1_500_000;
const MAX_PICTURE = 1_000_000;
const MAX_PICTURES_TOTAL = 3_000_000;
const MAX_WEB_PICTURES = 30;
const dataUri = (buf, type) => `data:${type};base64,${buf.toString("base64")}`;
const unescapeUrl = (u) => u.replace(/&amp;/gi, "&").trim();

/** found: { html, inline: async (cid) => Buffer | undefined } */
export async function formattedEmail(found, pictures = false) {
    let html = String(found?.html ?? "");
    if (!html.trim()) return { html: "" };
    if (html.length > MAX_HTML) return { html: "", html_note: "This email is too large to show formatted." };
    let room = MAX_PICTURES_TOTAL;
    const put = new Map();
    const add = (src, buf) => {
        const type = buf && buf.length <= Math.min(MAX_PICTURE, room) ? sniff(buf, "") : null;
        if (!type || type === "image/svg+xml") return;
        room -= buf.length;
        put.set(src, dataUri(buf, type));
    };
    const cids = [...new Set([...html.matchAll(/cid:([^"'\s)>]+)/gi)].map((m) => m[1]))];
    for (const c of cids) {
        let id = c;
        try { id = decodeURIComponent(unescapeUrl(c)); } catch { /* keep as written */ }
        add("cid:" + c, await found.inline(id).catch(() => undefined));
    }
    const web = [...new Set([
        ...[...html.matchAll(/<img\b[^>]*?\ssrc\s*=\s*["'](https?:\/\/[^"']+)["']/gi)].map((m) => m[1]),
        ...[...html.matchAll(/\sbackground\s*=\s*["'](https?:\/\/[^"']+)["']/gi)].map((m) => m[1]),
        ...[...html.matchAll(/url\(\s*(?:["']|&quot;)?(https?:\/\/[^"')&\s]+)/gi)].map((m) => m[1]),
    ])];
    if (pictures) {
        const list = web.slice(0, MAX_WEB_PICTURES);
        const got = new Array(list.length);
        let next = 0;
        await Promise.all(Array.from({ length: 6 }, async () => {
            while (next < list.length) {
                const i = next++;
                got[i] = await get(unescapeUrl(list[i]).replace(/^http:/i, "https:"), "image/*").then((r) => r.buf, () => undefined);
            }
        }));
        list.forEach((src, i) => add(src, got[i]));
    }
    // Longest first, so one address that starts with another is not cut short.
    for (const [src, uri] of [...put].sort((a, b) => b[0].length - a[0].length)) html = html.split(src).join(uri);
    return { html, web_pictures: web.length, web_pictures_shown: web.filter((s) => put.has(s)).length };
}
