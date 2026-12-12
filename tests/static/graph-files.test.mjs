import test from "node:test";
import assert from "node:assert/strict";
import {deflateRawSync} from "node:zlib";
import {readGraphFile} from "../../web/assets/graph-files.js";

test("Markdown 按 UTF-8 解码并统一分行，TXT 使用文件名作为标题", async () => {
  const markdown = new File(["\ufeff# 线性代数\r\n向量\r矩阵\u2028张量"], "笔记.MD");
  assert.deepEqual(await readGraphFile(markdown), {
    name: "笔记.MD", title: "线性代数", text: "# 线性代数\n向量\n矩阵\n张量",
  });
  const txt = new File(["# 数据\n"], "实验.txt");
  assert.deepEqual(await readGraphFile(txt), {name: "实验.txt", title: "实验", text: "# 数据\n"});
});

test("拒绝二进制、无正文、超限和不支持的格式", async () => {
  await assert.rejects(readGraphFile(new File([new Uint8Array([255])], "1.txt")), /UTF-8/);
  await assert.rejects(readGraphFile(new File(["x\0"], "2.txt")), /正文/);
  await assert.rejects(readGraphFile(new File([" \n"], "3.txt")), /正文/);
  await assert.rejects(readGraphFile(new File(["x".repeat(320001)], "4.txt")), /32 万/);
  await assert.rejects(readGraphFile({name: "5.pdf", size: 21 * 1024 * 1024}), /20 MB/);
  await assert.rejects(readGraphFile(new File(["内容"], "6.doc")), /DOCX/);
});

// 仅构造包含 word/document.xml 的 ZIP，在离线测试中覆盖实际解压与 XML 解析。
function docx(xml, declaredSize) {
  const name = Buffer.from("word/document.xml");
  const data = deflateRawSync(xml, {level: declaredSize ? 0 : 6});
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(declaredSize ?? Buffer.byteLength(xml), 22);
  local.writeUInt16LE(name.length, 26);
  const directory = Buffer.alloc(46);
  directory.writeUInt32LE(0x02014b50);
  local.copy(directory, 6, 4);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + data.length, 16);
  return new File([local, name, data, directory, name, end], "课堂.docx");
}

test("DOCX 保留正文、段落和行内换行，排除域代码及非 Word 标签", async () => {
  const file = docx('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body><w:p><w:r><w:t>基础</w:t><w:t>知识</w:t><w:br/><w:t>A &amp; B</w:t></w:r></w:p>' +
    '<w:p><w:r><w:instrText>HYPERLINK "网址"</w:instrText><t>隐藏</t><w:t>链接</w:t></w:r></w:p>' +
    '</w:body></w:document>');
  assert.deepEqual(await readGraphFile(file), {
    name: "课堂.docx", title: "课堂", text: "基础知识\nA & B\n链接",
  });
});

test("DOCX 拒绝失效压缩包、超大解压条目和 DTD 声明", async () => {
  await assert.rejects(readGraphFile(new File(["无效"], "1.docx")), /DOCX/);
  await assert.rejects(readGraphFile(docx(" ".repeat(50000), 22 * 1024 * 1024)), /过大/);
  await assert.rejects(readGraphFile(docx('<!DOCTYPE a SYSTEM "external"><a/>')), /类型声明/);
});

// 动态生成最小双页 PDF，第一页空白，验证页码不会因跳过空页而改变。
function pdf(visibleText) {
  const content = "BT /F1 12 Tf 30 90 Td (" + visibleText + ") Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 200 200] >>",
    "<< /Type /Page /Parent 2 0 R >>",
    "<< /Type /Page /Parent 2 0 R /Contents 5 0 R /Resources << /Font << /F1 6 0 R >> >> >>",
    "<< /Length " + content.length + " >>\nstream\n" + content + "\nendstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  let xref = "xref\n0 7\n0000000000 65535 f \n";
  objects.forEach((value, index) => {
    xref += String(body.length).padStart(10, "0") + " 00000 n \n";
    body += (index + 1) + " 0 obj\n" + value + "\nendobj\n";
  });
  const end = "trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n" + body.length + "\n%%EOF";
  return new File([body, xref, end], "教材.pdf");
}

test("PDF 使用原页码作为章节，无文本层时提示 OCR", async () => {
  assert.deepEqual(await readGraphFile(pdf("Linear algebra")), {
    name: "教材.pdf", title: "教材", text: "## 第 2 页\nLinear algebra",
  });
  await assert.rejects(readGraphFile(pdf("")), /OCR/);
});
