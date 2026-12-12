import {fileSuffix} from "./core.js";

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_CHARS = 320000;
const MAX_PAGES = 500;
const utf8 = new TextDecoder("utf-8", {fatal: true});

// 只把可操作的错误展示给用户，解析器的原始异常可能包含文档片段。
class FileError extends Error {}

function checkLength(size) {
  if (size > MAX_CHARS) throw new FileError("正文超过 32 万字符，请拆分后选择需要的章节。");
}

async function readDocx(bytes) {
  const {unzipSync, parser} = await import("./vendor/document-readers.min.js");
  // 只解压 Word 正文，不处理宏、外链、批注、图片或其他嵌入文件。
  const entry = "word/document.xml";
  let found = false;
  const files = unzipSync(bytes, {filter({name, originalSize}) {
    if (name !== entry) return false;
    if (found || originalSize > MAX_BYTES) throw new FileError("Word 正文过大或结构异常，请另存为 TXT。");
    found = true;
    return true;
  }});
  if (!found || files[entry].length > MAX_BYTES) throw new FileError("无法找到有效的 Word 正文，请另存为 DOCX。");
  const xml = utf8.decode(files[entry]);
  const reader = parser(true, {xmlns: true, strictEntities: true});
  const word = new Set([
    "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "http://purl.oclc.org/ooxml/wordprocessingml/main",
  ]);
  const stack = [];
  let body = false;
  let text = "";
  reader.ondoctype = () => { throw new FileError("不支持带文档类型声明的 Word 正文。"); };
  reader.onopentag = ({uri, local}) => {
    if (stack.length >= 128) throw new FileError("Word 文档嵌套过深，请另存为 TXT。");
    // 按命名空间识别 Word 元素，避免把图片、标记及字段代码混入可引用的文字。
    const tag = word.has(uri) ? local : "";
    stack.push(tag);
    if (tag === "body") body = true;
    if (!body) return;
    if (tag === "tab") text += "\t";
    if (tag === "br" || tag === "cr") text += "\n";
  };
  reader.ontext = reader.oncdata = (value) => {
    if (body && stack.at(-1) === "t") {
      text += value;
      checkLength(text.length);
    }
  };
  reader.onclosetag = () => {
    const tag = stack.pop();
    if (tag === "body") body = false;
    if (body && tag === "p") text += "\n";
  };
  reader.write(xml).close();
  return text.trimEnd();
}

// 一些中日韩字体未嵌入 Unicode 映射。由本站按需提供 PDF.js 字符表，
// 文件名仅用于查表，不会把 PDF 内容或其中的链接拼入网络请求。
class PdfTextResources {
  async fetch({kind, filename}) {
    if (kind !== "cMapUrl") throw new Error("仅加载文字映射。");
    this.maps ??= this.loadMaps();
    const maps = await this.maps;
    if (!Object.hasOwn(maps, filename)) throw new Error("缺少文字映射。");
    return maps[filename].slice();
  }

  async loadMaps() {
    const {unzipSync} = await import("./vendor/document-readers.min.js");
    const response = await fetch(new URL("./vendor/pdf-cmaps-6.5.438.zip", import.meta.url));
    if (!response.ok) throw new Error("文字映射加载失败。");
    return unzipSync(new Uint8Array(await response.arrayBuffer()));
  }
}

async function readPdf(bytes) {
  const pdf = await import("./vendor/pdf-6.5.438.min.js");
  pdf.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker-6.5.438.min.js", import.meta.url).href;
  const task = pdf.getDocument({
    data: bytes, disableFontFace: true, isEvalSupported: false, useWasm: false,
    useWorkerFetch: false, BinaryDataFactory: PdfTextResources, verbosity: 0,
  });
  try {
    const document = await task.promise;
    if (document.numPages > MAX_PAGES) throw new FileError("PDF 超过 500 页，请拆分后选择需要的章节。");
    const pages = [];
    let length = 0;
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      let text = "";
      for (const item of content.items) {
        text += item.str + (item.hasEOL ? "\n" : "");
        checkLength(length + text.length);
      }
      page.cleanup();
      // 空白页不产生伪证据，后续页面仍按 PDF 的原始页码标记。
      if (text.trim()) {
        const section = "## 第 " + number + " 页\n" + text.trim();
        pages.push(section);
        length += section.length;
      }
    }
    if (!pages.length) throw new FileError("PDF 中未提取到文字，扫描件请先用 OCR 识别再导入。");
    return pages.join("\n\n");
  } catch (error) {
    if (error.name === "PasswordException") throw new FileError("PDF 受密码保护，请先解密后导入。");
    throw error;
  } finally {
    await task.destroy();
  }
}

/** 浏览器本地提取正文，不传输源文件。所有引文、行号均以返回的 text 为准。 */
export async function readGraphFile(file) {
  const name = file.name;
  const suffix = fileSuffix(name);
  if (![".txt", ".md", ".markdown", ".docx", ".pdf"].includes(suffix)) {
    throw new FileError("仅支持 PDF、DOCX、Markdown 和 TXT，请将旧版 Word 文件另存为 DOCX。");
  }
  if (!file.size) throw new FileError("文件为空，请选择有文字内容的资料。");
  if (file.size > MAX_BYTES) throw new FileError("单个文件不能超过 20 MB，请先拆分文件。");
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new FileError("无法读取本地文件，请检查文件是否仍可访问。");
  }
  let text;
  try {
    if (suffix === ".pdf") text = await readPdf(bytes);
    else if (suffix === ".docx") text = await readDocx(bytes);
    else text = utf8.decode(bytes);
  } catch (error) {
    if (error instanceof FileError) throw error;
    if (suffix === ".pdf") throw new FileError("无法读取 PDF，请检查文件是否完整或另存为 TXT。");
    if (suffix === ".docx") throw new FileError("无法读取 DOCX，请检查文件是否加密或损坏。");
    throw new FileError("文本编码有误，请另存为 UTF-8 后导入。");
  }
  // 与原文查看器的分行边界保持一致，防止特殊换行符导致证据高亮错位。
  text = text.replace(/\r\n|[\r\v\f\x1c-\x1e\u0085\u2028\u2029]/g, "\n");
  if (!text.trim() || text.includes("\0")) throw new FileError("文件没有可用正文，请检查内容和编码。");
  checkLength(text.length);
  const heading = [".md", ".markdown"].includes(suffix) && text.match(/^#[ \t]+([^\n]+)/);
  const title = (heading && heading[1].length <= 120 && heading[1].trim()) || name.slice(0, -suffix.length);
  return {name, title, text};
}
