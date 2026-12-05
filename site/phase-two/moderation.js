function element(tag, label) {
  const node = document.createElement(tag);
  if (label) node.textContent = label;
  return node;
}

function action(label, run) {
  const button = element("button", label);
  button.type = "button";
  button.addEventListener("click", (event) => {
    if (event.isTrusted) void run(button);
  });
  return button;
}

export function mountModeration({ toolbar, publication, api }) {
  const dialog = element("dialog");
  dialog.id = "moderation-dialog";
  dialog.setAttribute("aria-labelledby", "moderation-title");
  document.body.append(dialog);

  let account;
  let activeReportReview;
  const review = action("Review reports", showReports);
  review.hidden = true;
  toolbar.append(review);
  if (publication) {
    document.querySelector(".app-toolbar").append(action("Report sketch", showReportForm));
  }

  function show(title, content) {
    const heading = element("h2", title);
    heading.id = "moderation-title";
    dialog.replaceChildren(heading, content, action("Close", () => dialog.close()));
    if (!dialog.open) dialog.showModal();
  }

  function showReportForm() {
    const form = element("form");
    const label = element("label", "Reason for reporting");
    const reason = element("textarea");
    reason.required = true;
    reason.maxLength = 500;
    reason.rows = 4;
    label.append(reason);
    const submit = element("button", "Send report");
    submit.type = "submit";
    const status = element("p");
    status.setAttribute("role", "status");
    form.append(label, submit, status);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!event.isTrusted || submit.disabled) return;
      const text = reason.value.trim();
      if (!text) {
        status.textContent = "Enter a reason for reporting.";
        return;
      }
      submit.disabled = true;
      status.textContent = "";
      try {
        await api("/api/publications/" + publication.id + "/reports", {
          method: "POST", data: { reason: text }, csrf: account?.csrf,
        });
        if (dialog.open && dialog.contains(form)) {
          status.textContent = "Report received. A maintainer will review it.";
          label.remove();
          submit.remove();
        }
      } catch (error) {
        status.textContent = error.status === 404 ? "This sketch is no longer available." : "Could not send your report. Try again.";
        submit.disabled = false;
      }
    });
    show("Report sketch", form);
    reason.focus();
  }

  async function showReports() {
    const reviewSession = account?.csrf;
    if (!account?.maintainer || !reviewSession) return;
    const body = element("div", "Loading reports…");
    body.setAttribute("aria-live", "polite");
    activeReportReview = body;
    show("Review reports", body);
    const current = () => dialog.open && dialog.contains(body) && account?.csrf === reviewSession;
    try {
      const { reports } = await api("/api/moderation/reports");
      if (!current()) return;
      body.replaceChildren();
      if (!reports.length) {
        body.textContent = "No reports.";
        return;
      }
      const list = element("ul");
      for (const report of reports) {
        const row = element("li");
        if (report.status === "active") {
          const link = element("a", report.title);
          link.href = "/s/" + report.publicationId;
          row.append(link);
        } else {
          row.append(element("strong", report.title));
        }
        row.append(element("p", "By " + report.author + " · " + report.status));
        row.append(element("p", report.reason));
        if (report.status === "active") {
          row.append(action("Remove sketch", () => {
            const confirm = element("div");
            confirm.append(element("p", "Remove “" + report.title + "” from the public gallery? Its private draft will stay with the owner."));
            const status = element("p");
            status.setAttribute("role", "status");
            confirm.append(action("Confirm removal", async (button) => {
              if (account?.csrf !== reviewSession) return;
              button.disabled = true;
              try {
                await api("/api/moderation/publications/" + report.publicationId, {
                  method: "DELETE", csrf: reviewSession,
                });
                if (dialog.open && dialog.contains(confirm)) {
                  await showReports();
                  if (activeReportReview) {
                    const removed = element("p", "Published sketch removed.");
                    removed.setAttribute("role", "status");
                    activeReportReview.prepend(removed);
                  }
                  window.dispatchEvent(new Event("triode:publication-removed"));
                }
              } catch {
                status.textContent = "Could not remove this sketch. Try again.";
                button.disabled = false;
              }
            }), action("Back to reports", showReports), status);
            activeReportReview = confirm;
            show("Remove published sketch", confirm);
          }));
        }
        list.append(row);
      }
      body.append(list);
    } catch {
      if (current()) body.textContent = "Could not load reports. Close and try again.";
    }
  }

  return (next) => {
    if (activeReportReview && dialog.contains(activeReportReview) &&
      (next?.csrf !== account?.csrf || !next?.maintainer)) {
      dialog.close();
      dialog.replaceChildren();
    }
    account = next;
    review.hidden = !account?.maintainer;
  };
}
