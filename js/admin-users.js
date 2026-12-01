const $ = (s) => document.querySelector(s);
let accountList = [],
  issued = [];
function message(id, text, error = false) {
  const el = $(id);
  el.textContent = text;
  el.classList.toggle("error", error);
}
function addInputRow() {
  const tr = document.createElement("tr");
  tr.innerHTML =
    '<td><input class="new-id" maxlength="64" placeholder="例: class01"></td><td><input class="new-name" maxlength="40" placeholder="表示名"></td><td><div class="password-cell"><input class="new-password" type="text" minlength="12" maxlength="72" autocomplete="new-password" placeholder="12文字以上"><button class="btn secondary small generate-password" type="button">ランダム生成</button></div></td>';
  $("#newAccountRows").append(tr);
}
function generatePassword(length = 18) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789",
    limit = Math.floor(256 / chars.length) * chars.length;
  let value = "";
  while (value.length < length) {
    const bytes = crypto.getRandomValues(
      new Uint8Array(length - value.length + 8),
    );
    for (const byte of bytes) {
      if (byte < limit) value += chars[byte % chars.length];
      if (value.length === length) break;
    }
  }
  return value;
}
async function adminSession() {
  if (!window.authClient) {
    location.replace("login.html?error=config");
    return null;
  }
  const {
    data: { session },
  } = await authClient.auth.getSession();
  if (!session) {
    location.replace("login.html");
    return null;
  }
  if (session.user.app_metadata?.role !== "admin") {
    document.querySelector("main").innerHTML =
      '<section class="card"><h1>管理者権限が必要です</h1><a class="btn secondary" href="mypage.html">マイページへ戻る</a></section>';
    return null;
  }
  return session;
}
async function invoke(body) {
  const { data, error } = await authClient.functions.invoke(
    "admin-create-user",
    { body },
  );
  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  return data;
}
async function loadAccounts() {
  message("#accountMessage", "一覧を読み込み中…");
  try {
    const data = await invoke({ action: "list-users" });
    accountList = (data.accounts || []).sort((a, b) =>
      a.id.localeCompare(b.id, undefined, {
        numeric: true,
        sensitivity: "base",
      }),
    );
    $("#accountRows").innerHTML = accountList
      .map(
        (a, i) =>
          `<tr><td>${i + 1}</td><td>${escapeHtml(a.id)}</td><td>${escapeHtml(a.display_name || "")}</td><td>${a.created_at ? new Date(a.created_at).toLocaleDateString("ja-JP") : ""}</td></tr>`,
      )
      .join("");
    $("#printStart").value = 1;
    $("#printEnd").value = Math.max(1, accountList.length);
    $("#printStart").max = Math.max(1, accountList.length);
    $("#printEnd").max = Math.max(1, accountList.length);
    message("#accountMessage", `${accountList.length}件のアカウント`);
  } catch (e) {
    message(
      "#accountMessage",
      e.message || "一覧を読み込めませんでした。",
      true,
    );
  }
}
function escapeHtml(value) {
  const d = document.createElement("div");
  d.textContent = value;
  return d.innerHTML;
}
function printTable(rows, withPasswords = false) {
  const title = withPasswords
    ? "今回発行したアカウント"
    : "利用者アカウント一覧";
  $("#printArea").innerHTML =
    `<h1>${title}</h1><table class="bulk-table"><thead><tr><th>ID</th><th>表示名</th>${withPasswords ? "<th>初期パスワード</th>" : ""}</tr></thead><tbody>${rows.map((a) => `<tr><td>${escapeHtml(a.id)}</td><td>${escapeHtml(a.display_name || "")}</td>${withPasswords ? `<td>${escapeHtml(a.password || "")}</td>` : ""}</tr>`).join("")}</tbody></table>`;
  document.body.classList.add("printing");
  window.print();
}
$("#addAccountRow").onclick = addInputRow;
for (let i = 0; i < 5; i++) addInputRow();
$("#newAccountRows").onclick = (e) => {
  const button = e.target.closest(".generate-password");
  if (!button) return;
  const input = button.closest("tr").querySelector(".new-password");
  input.value = generatePassword();
  input.focus();
  input.select();
};
$("#createAccounts").onclick = async () => {
  const users = [...document.querySelectorAll("#newAccountRows tr")]
    .map((tr) => ({
      id: tr.querySelector(".new-id").value.trim(),
      display_name: tr.querySelector(".new-name").value.trim(),
      password: tr.querySelector(".new-password").value,
    }))
    .filter((row) => row.id || row.display_name || row.password);
  if (!users.length) {
    message("#createMessage", "発行する利用者情報を入力してください。", true);
    return;
  }
  if (users.some((row) => !row.id || row.password.length < 12)) {
    message(
      "#createMessage",
      "各行にIDと12文字以上の初期パスワードを入力してください。",
      true,
    );
    return;
  }
  if (users.length > 100) {
    message("#createMessage", "一度に発行できるのは100件までです。", true);
    return;
  }
  const button = $("#createAccounts");
  button.disabled = true;
  button.textContent = "発行中…";
  try {
    const data = await invoke({ action: "create-users", users });
    issued = data.created || [];
    $("#createdCredentials").classList.toggle("hidden", issued.length === 0);
    $("#credentialList").innerHTML = issued
      .map(
        (a) =>
          `<div class="credential-row"><b>${escapeHtml(a.id)}</b>　${escapeHtml(a.display_name)}<br><span>初期パスワード：</span><code>${escapeHtml(a.password)}</code></div>`,
      )
      .join("");
    const failed = data.failed || [];
    message(
      "#createMessage",
      `${issued.length}件を発行しました。${failed.length ? ` 発行できなかった行: ${failed.map((x) => `${x.id || "未設定"}（${x.error}）`).join("、")}` : ""}`,
      failed.length > 0,
    );
    if (issued.length) await loadAccounts();
  } catch (e) {
    message("#createMessage", e.message || "発行できませんでした。", true);
  } finally {
    button.disabled = false;
    button.textContent = "入力したアカウントを一括発行";
  }
};
$("#reloadAccounts").onclick = loadAccounts;
$("#printRange").onclick = () => {
  const start = Math.max(1, +$("#printStart").value || 1),
    end = Math.min(
      accountList.length,
      +$("#printEnd").value || accountList.length,
    );
  if (!accountList.length || start > end) {
    message("#accountMessage", "印刷する行の範囲を確認してください。", true);
    return;
  }
  printTable(accountList.slice(start - 1, end));
};
$("#printCredentials").onclick = () => printTable(issued, true);
window.addEventListener("afterprint", () => {
  document.body.classList.remove("printing");
  $("#printArea").innerHTML = "";
});
(async () => {
  if (await adminSession()) {
    await loadAccounts();
  }
})();
