import {DEFAULT_MODEL_BASE_URLS} from "./model.js?v=2.1";
import {generateGraph, planGraph, batchLimit} from "./graph-generate.js?v=22";

const $ = (id) => document.getElementById(id);
const providers = [
  ["DeepSeek", "deepseek-flash"], ["OpenAI", "gpt-4o-mini"], ["硅基流动", "Qwen/Qwen2.5-72B-Instruct"],
];
const provider = $("provider");
DEFAULT_MODEL_BASE_URLS.forEach((url,i) => provider.append(new Option(providers[i][0], url)));
$("model").value = providers[0][1];
let running;
window.addEventListener("pagehide", () => {
  running?.abort();
  $("key").value = "";
  $("working").close();
  $("settings").close();
});

function error(text) {
  $("config-error").textContent = text;
  $("config-error").hidden = !text;
}

// 创建、增量抽取及扩展使用同一个确认窗口。只预览本轮实际发送的输入。
export async function requestGraph(input = null, action = "create") {
  const creating = action === "create";
  const expand = action === "expand";
  const plan = input && planGraph(input);
  const settings = $("settings");
  $("review").hidden = $("consent-row").hidden = !input;
  $("settings-title").textContent = !input ? "模型配置" : creating ? "确认生成" : expand ? "确认 AI 扩展" : "确认增量抽取";
  $("proceed").textContent = !input ? "使用此配置" : creating ? "立即生成" : "生成预览";
  $("name-row").hidden = !creating;
  if (input) {
    const {requests,characters,limit} = plan;
    const size = input.documents.length;
    const title = input.topic || input.documents[0].title + (size > 1 ? " 等 " + size + " 份资料" : "");
    if (creating) $("map-name").value = title.replace(/\s+/g, " ").slice(0, 120);
    const source = expand ? "扩展「" + input.topic + "」" : input.topic ? "主题生成 · 无原文依据" : size + " 份资料";
    const volume = requests === 1 ? "建议模型生成不超过 " + batchLimit(input) + " 个节点"
      : "每批建议 " + batchLimit(input) + " 个节点，本次最多 " + limit + " 个";
    $("plan").textContent = [source, characters.toLocaleString("zh-CN") + " 字符", "预计 " + requests + " 次请求", volume].join(" · ");
  }
  function disclose() {
    $("consent").checked = false;
    const host = new URL(provider.value).hostname;
    const what = expand ? "当前知识点名称" : input?.topic ? "输入的主题" : creating ? "所选资料的正文" : "新增或替换的正文";
    const note = creating ? (input?.topic ? "主题图谱" : "图谱和所选原文") + "将保存在本浏览器。"
      : (expand ? "扩展内容由 AI 生成，没有原文依据。" : "其他文档不会发送。") + "预览后由你决定是否保存。";
    $("disclosure").textContent = "同意将" + what + "发送至 " + host + "，可能产生 API 费用。" + note;
  }
  provider.onchange = () => {
    $("key").value = "";
    $("model").value = providers[provider.selectedIndex][1];
    disclose();
  };
  disclose();
  error("");
  $("close-settings").onclick = () => settings.close();
  const consent = await new Promise(resolve => {
    settings.onclose = () => resolve(null);
    $("proceed").onclick = () => {
      const config = {baseUrl: provider.value, apiKey: $("key").value.trim(), model: $("model").value.trim()};
      if (!config.model || !config.apiKey) return error("请填写模型名称和 API Key。");
      const title = $("map-name").value.trim();
      if (input) {
        if (creating && !title) return error("请填写图谱名称。");
        if (!$("consent").checked) return error("请先确认发送的内容和可能产生的费用。");
      }
      settings.close();
      resolve({config,title});
    };
    settings.showModal();
    if (!$("key").value) $("key").focus();
  });
  settings.onclose = provider.onchange = $("proceed").onclick = null;
  if (!consent) return null;
  if (!input) {
    $("configure").querySelector("span").textContent = providers[provider.selectedIndex][0];
    return null;
  }
  const controller = new AbortController();
  running = controller;
  const onProgress = (done,total) => {
    $("progress").max = total;
    if (done) $("progress").value = done;
    else $("progress").removeAttribute("value");
    $("working-info").textContent = "已完成 " + done + " / " + total + " 次请求，停止后已发送的请求仍可能计费。";
  };
  $("stop").onclick = () => controller.abort();
  $("working").oncancel = e => { e.preventDefault(); controller.abort(); };
  $("working").showModal();
  onProgress(0, plan.requests);
  try {
    const result = await generateGraph({...input, config: consent.config, signal: controller.signal, onProgress});
    return creating ? {...result, mode: input.mode, title: consent.title} : result;
  } catch (e) {
    if (controller.signal.aborted) throw new Error("已停止生成，未继续发送资料。");
    throw e;
  } finally {
    running = null;
    $("working").close();
    $("working").oncancel = $("stop").onclick = null;
  }
}
