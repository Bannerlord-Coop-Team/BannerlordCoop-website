/** A double- or single-quoted XML attribute value; shared so the start-tag scan and the rewrite tokenize values alike. */
const XML_QUOTED_VALUE = String.raw`"[^"]*"|'[^']*'`;
/** Matches a comment or processing instruction, left as is, or a start tag (group 1) whose quoted attribute values are rewritten. */
const XML_MARKUP = new RegExp(String.raw`<!--[\s\S]*?-->|<\?[\s\S]*?\?>|(<[A-Za-z_][^<>"']*(?:(?:${XML_QUOTED_VALUE})[^<>"']*)*>)`, "gu");
const XML_QUOTED_ATTRIBUTE = new RegExp(XML_QUOTED_VALUE, "gu");

/** Writes tabs and line breaks inside start-tag attribute values as character references so the parser cannot normalize them to spaces. */
export function preserveAttributeWhitespace(xml: string): string {
    return xml.replace(XML_MARKUP, (markup, startTag: string | undefined) => {
        if (startTag === undefined) return markup;
        return startTag.replace(XML_QUOTED_ATTRIBUTE, attribute => attribute.replace(/[\t\r\n]/gu, char => `&#${char.charCodeAt(0)};`));
    });
}
