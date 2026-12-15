import {DEFAULT_MODEL_BASE_URLS, requestModelJson} from "./model.js?v=2.1";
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

// 复用创建、增量抽取的服务商白名单、确认和中止机制。学习功能每次只发送一份预览快照。
export function requestLesson(action, prompt, payload) {
  return requestGraph(null, action, {prompt, text: JSON.stringify(payload)});
}

export async function requestGraph(input = null, action = "create", lesson = null) {
  const creating = action === "create";
  const expand = action === "expand";
  const asking = action === "question";
  const plan = lesson ? {requests: 1} : input && planGraph(input);
  const settings = $("settings");
  $("review").hidden = $("consent-row").hidden = !plan;
  $("settings-title").textContent = !input ? "模型配置" : creating ? "确认生成" : expand ? "确认 AI 扩展" : "确认增量抽取";
  $("proceed").textContent = !input ? "使用此配置" : creating ? "立即生成" : "生成预览";
  $("name-row").hidden = !creating;
  $("lesson-review").hidden = !lesson;
  $("lesson-review").open = false;
  if (lesson) {
    $("settings-title").textContent = asking ? "确认图谱问答" : "确认 AI 规划";
    $("proceed").textContent = asking ? "生成回答" : "规划路径";
    $("plan").textContent = "预计 1 次请求 · " + lesson.text.length.toLocaleString("zh-CN") + " 字符 · 不发送学习进度";
    $("lesson-data").textContent = JSON.stringify(JSON.parse(lesson.text), null, 2);
  }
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
    if (lesson) {
      const content = asking ? "问题、相关知识点、连线和检索片段" : "学习目标、路径节点名称和关联关系";
      $("disclosure").textContent = "同意将" + content + "发送至 " + host + "，可能产生 API 费用。";
      return;
    }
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
      if (plan) {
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
  $("lesson-data").textContent = "";
  if (!consent) return null;
  if (!plan) {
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
  $("working-title").lastChild.textContent = lesson ? (asking ? "正在整理回答" : "正在规划学习路径") : "正在生成知识图谱";
  $("working").showModal();
  onProgress(0, plan.requests);
  try {
    if (lesson) {
      const base = consent.config.baseUrl;
      const budget = base === "https://api.openai.com/v1" ? "max_completion_tokens" : "max_tokens";
      return await requestModelJson(consent.config, {
        messages: [{role: "system", content: lesson.prompt}, {role: "user", content: lesson.text}],
        [budget]: asking ? 2048 : 4096,
        ...(base === "https://api.deepseek.com" ? {thinking: {type: "disabled"}} : {}),
      }, {signal: controller.signal, timeout: 120000});
    }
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
