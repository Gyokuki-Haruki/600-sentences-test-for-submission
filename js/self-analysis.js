const $ = (selector) => document.querySelector(selector);
const cfg = window.APP_CONFIG || {};
const client =
  cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase
    ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY)
    : null;

function escapeHtml(value) {
  const node = document.createElement("div");
  node.textContent = String(value ?? "");
  return node.innerHTML;
}

function showMessage(message, isError = false) {
  const status = $("#analysisStatus");
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function renderAnalysis(data) {
  const root = $("#analysisReport");
  root.classList.remove("hidden");
  if (!data.count) {
    root.innerHTML =
      '<div class="card analysis-empty"><h2>分析できる解答がありません</h2><p>解答文が保存されているテストに回答すると、ここに分析を表示します。</p></div>';
    return;
  }

  const categoryMeta = [
    ["important_patterns", "重要な構文を押さえられていない"],
    ["vocabulary", "語彙不足がある"],
    ["tense_and_number", "時制・単数形・複数形などのミスがみられる"],
  ];
  const categoryLabels = Object.fromEntries(categoryMeta);
  const categoryCards = categoryMeta
    .map(([key, title]) => {
      const count = data.categoryCounts?.[key] || 0;
      return `<div class="card"><span>${escapeHtml(title)}</span><b>${count}<small>文</small></b></div>`;
    })
    .join("");
  const sentenceResults = (data.sentence_results || [])
    .map((item, index) => {
      const tags = (item.categories || []).length
        ? item.categories
            .map((key) => `<span class="analysis-category-tag">${escapeHtml(categoryLabels[key] || key)}</span>`)
            .join("")
        : '<span class="analysis-category-tag clear">該当するミスなし</span>';
      return `<article class="card analysis-answer-item">
        <div class="analysis-answer-heading"><b>解答 ${index + 1}</b><span>${escapeHtml(item.sentence_id)}</span><span class="pill">アプリ判定：${item.correct ? "正解" : "不正解"}</span></div>
        <div class="analysis-answer-categories">${tags}</div>
        <p><b>問題</b><br>${escapeHtml(item.question)}</p>
        <p><b>正解文</b><br>${escapeHtml(item.expected_answer)}</p>
        <p><b>あなたの解答</b><br>${escapeHtml(item.learner_answer || "（未入力）")}</p>
        <p class="analysis-answer-feedback"><b>AIの判定理由</b><br>${escapeHtml(item.feedback)}</p>
      </article>`;
    })
    .join("");
  const practice = (data.next_steps || [])
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join("");

  root.innerHTML = `
    <section class="analysis-summary">
      <div class="card"><span>分析した解答</span><b>${data.count}<small>件</small></b></div>
      <div class="card"><span>正解</span><b>${data.correct}<small>件</small></b></div>
      <div class="card"><span>分類が付いた解答</span><b>${data.sentence_results.filter((item) => item.categories.length > 0).length}<small>件</small></b></div>
    </section>
    <section class="card analysis-method"><h2>全体のまとめ</h2><p>${escapeHtml(data.overview)}</p></section>
    <section class="analysis-summary">${categoryCards}</section>
    <section class="analysis-method"><h2>一文ずつの判定</h2><p>1つの解答に複数の分類が付くことがあります。分類数は重複を含みます。</p><div class="analysis-answer-list">${sentenceResults}</div></section>
    <section class="card analysis-method"><h2>次に試すこと</h2><ol>${practice}</ol><p>AIによる学習の目安です。解答の判定や文法説明に誤りが含まれる場合があります。</p></section>`;
}

async function runAnalysis() {
  const button = $("#runAnalysis");
  button.disabled = true;
  button.textContent = "分析中…";
  $("#analysisReport").classList.add("hidden");
  showMessage("Supabaseから解答を読み込んでいます…");

  try {
    const { data: recentAnswers, error: historyError } = await client.rpc(
      "get_recent_sentence_test_answers",
      { p_test_limit: 100, p_answer_limit: 30 },
    );
    if (historyError) throw new Error("解答履歴を読み込めませんでした。データベース設定を確認してください。");


    const answers = (recentAnswers || []).filter(
      (row) => typeof row.answer_text === "string" && row.answer_text.trim(),
    ).slice(0, 30);
    if (!answers.length) {
      renderAnalysis({ count: 0 });
      showMessage("解答文が保存されている履歴がありません。以前の解答で本文を保存していない場合は、再度テストに回答すると分析できます。");
      return;
    }

    showMessage(`解答 ${answers.length} 件をAIで分析しています…`);
    const response = await fetch("data/sentences.json");
    if (!response.ok) throw new Error("英文データを読み込めませんでした。");
    const book = await response.json();
    const sentences = new Map((book.sentences || []).map((item) => [item.id, item]));
    const sentenceInfo = answers
      .map((row) => {
        const sentence = sentences.get(row.sentence_id);
        return sentence
          ? { id: row.sentence_id, japanese: sentence.ja, expected: sentence.en }
          : null;
      })
      .filter(Boolean);

    const { data, error } = await client.functions.invoke("openai-self-analysis", {
      body: { answerIds: answers.map((row) => row.id), sentenceInfo },
    });
    if (error) {
      let detail = "";
      try {
        detail = (await error.context?.clone().json())?.error || "";
      } catch {
        // Use the general setup message if the function returned no JSON body.
      }
      throw new Error(detail || "AI分析を実行できませんでした。APIキーとEdge Functionの設定を確認してください。");
    }
    if (data?.error) throw new Error(data.error);
    renderAnalysis(data);
    showMessage(`Supabaseに保存された直近の解答 ${data.count} 件を分析しました。分析結果は画面にのみ表示し、保存していません。`);
  } catch (error) {
    showMessage(error.message || "分析に失敗しました。設定を確認してもう一度お試しください。", true);
  } finally {
    button.disabled = false;
    button.textContent = "もう一度分析する　→";
  }
}

$("#runAnalysis").onclick = runAnalysis;
$("#analysisLogout").onclick = async () => {
  await client?.auth.signOut();
  location.replace("login.html");
};

(async () => {
  if (!client) {
    location.replace("login.html?error=config");
    return;
  }
  const {
    data: { session },
  } = await client.auth.getSession();
  if (!session) {
    location.replace("login.html");
    return;
  }
  if (session.user.app_metadata?.must_change_password) {
    location.replace("mypage.html?firstLogin=1");
    return;
  }
  $("#analysisApp").classList.remove("hidden");
  const { data: profile } = await client
    .from("user_profiles")
    .select("display_name")
    .eq("user_id", session.user.id)
    .maybeSingle();
  $("#analysisUserName").textContent =
    profile?.display_name || session.user.email.split("@")[0];
})();
