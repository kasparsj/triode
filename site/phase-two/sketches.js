const sketchApi = "/api/sketches";
const writeErrors = {
  409: "This draft changed in another editor. Reopen it before saving again.",
  412: "The editor updated while you were working. Your edits are still open.",
};
const button = (label, action) => {
  const item = document.createElement("button");
  item.type = "button";
  item.textContent = label;
  item.addEventListener("click", (event) => {
    if (event.isTrusted) void action();
  });
  return item;
};

function trustedLink(label, href) {
  const link = document.createElement("a");
  link.textContent = label;
  try {
    const url = new URL(href, location.origin);
    if (url.protocol === "https:" || url.origin === location.origin) {
      link.href = url.href;
      link.rel = "noopener noreferrer";
    }
  } catch {
    // The attribution label remains readable without a link.
  }
  return link;
}

function appendSource(container, source) {
  for (let item = source; item; item = item.sourceAttribution) {
    const revision = document.createElement("code");
    revision.textContent = item.revisionId.slice(0, 12);
    revision.title = item.revisionId;
    container.append(
      document.createTextNode(" · Source "), trustedLink(item.title, item.sourceUrl),
      ...(item.author ? [document.createTextNode(" by " + item.author)] : []),
      document.createTextNode(" · "), trustedLink(item.license.name, item.license.url),
      document.createTextNode(" · Source revision "), revision,
    );
    if (item.upstreamCredit) {
      container.append(document.createTextNode(" · "), item.upstreamUrl
        ? trustedLink(item.upstreamCredit, item.upstreamUrl) : item.upstreamCredit);
    }
    if (item.upstreamLicense) {
      container.append(document.createTextNode(" · "), trustedLink(item.upstreamLicense.name, item.upstreamLicense.url));
    }
  }
}

function sketchUrl(sketch) {
  const url = new URL(sketch.rendererPath, location.origin);
  if (url.origin !== location.origin) throw new Error("Unexpected editor path");
  url.searchParams.set("sketch", sketch.id);
  const backend = new URLSearchParams(location.search).get("backend");
  if (backend) url.searchParams.set("backend", backend);
  return url.href;
}

function closeDialog(dialog) {
  if (dialog.open) dialog.close();
  dialog.replaceChildren();
}

export function mountSketches({ toolbar, appShell, api, signIn, say, hasPendingFork, refreshSession }) {
  const actions = document.createElement("div");
  actions.className = "sketch-actions";
  toolbar.append(actions);

  const dialog = document.createElement("dialog");
  dialog.id = "sketch-dialog";
  dialog.setAttribute("aria-labelledby", "sketch-dialog-title");
  document.body.append(dialog);

  const attribution = document.createElement("section");
  attribution.className = "sketch-attribution";
  attribution.setAttribute("aria-label", "Source attribution");
  attribution.hidden = true;
  if (appShell) toolbar.after(attribution);

  let account;
  let privateId;
  let sketch;
  let loaded = false;
  let generation = 0;
  let working = false;
  let mutation;

  const drafts = button("My Sketches", showList);
  const fork = button("Fork", async () => {
    const context = appShell.sketchContext();
    if (context?.kind !== "fork") return;
    if (!account?.profile) {
      signIn({ kind: "fork", id: context.exampleId, revisionId: context.baseRevisionId });
      return;
    }
    await work(async (active) => {
      const current = await appShell.captureSketch();
      if (!active()) return;
      if (current?.baseRevisionId !== context.baseRevisionId) throw new Error("Draft unavailable");
      const created = await createSketch(current);
      if (created) open(created);
    }, "Could not fork this sketch. Try again.");
  });
  const create = button("Save sketch", showCreate);
  const save = button("Save draft", saveDraft);
  const checkpoint = button("Save checkpoint", saveCheckpoint);
  const checkpoints = button("Checkpoints", showCheckpoints);
  const publish = button("Publish sketch", showPublish);
  actions.append(drafts, fork, create, save, checkpoint, checkpoints, publish);

  function render() {
    const context = appShell?.sketchContext();
    const signedIn = Boolean(account?.profile);
    const canEdit = signedIn && Boolean(sketch && sketch.id === privateId);
    drafts.hidden = !signedIn;
    fork.hidden = context?.kind !== "fork";
    create.hidden = !signedIn || context?.kind !== "new";
    save.hidden = !canEdit;
    checkpoint.hidden = !canEdit;
    checkpoints.hidden = !canEdit;
    publish.hidden = !canEdit;
    for (const element of actions.querySelectorAll("button")) element.disabled = working;
    fork.disabled ||= hasPendingFork();
  }

  function renderAttribution() {
    const source = sketch?.attribution;
    attribution.hidden = !sketch || !account?.profile;
    attribution.replaceChildren();
    if (!attribution.hidden) {
      const title = document.createElement("strong");
      title.textContent = sketch.title;
      attribution.append(title, document.createTextNode(" · Private draft"));
    }
    appendSource(attribution, source);
  }

  function reset() {
    generation++;
    loaded = false;
    sketch = undefined;
    working = false;
    mutation = undefined;
    closeDialog(dialog);
    appShell?.clearPrivateSketch();
    render();
    renderAttribution();
  }

  function sync(next) {
    const id = appShell?.getPrivateSketchId();
    const changed = id !== privateId || next?.csrf !== account?.csrf;
    account = next;
    privateId = id;
    if (changed) reset();
    else render();
    if (id == null) return;
    if (!account?.profile) {
      appShell.setPrivateSketchStatus(account ? "Sign in to open this private sketch." : "");
      return;
    }
    if (!loaded) void loadPrivate(id);
  }

  async function loadPrivate(id) {
    const request = generation;
    loaded = true;
    appShell.setPrivateSketchStatus("Opening private sketch…");
    try {
      const result = await api(sketchApi + "/" + encodeURIComponent(id));
      if (request !== generation) return;
      if (!appShell.showPrivateSketch(result.sketch)) throw new Error("Editor unavailable");
      sketch = result.sketch;
      appShell.setPrivateSketchStatus("");
      render();
      renderAttribution();
    } catch (error) {
      if (request !== generation) return;
      if (error.status === 401) {
        refreshSession();
        return;
      }
      appShell.setPrivateSketchStatus(error.status === 404 ? "This private sketch is unavailable." :
        "Could not open this sketch. Reload to try again.");
    }
  }

  function showDialog(title, body) {
    const heading = document.createElement("h2");
    heading.id = "sketch-dialog-title";
    heading.textContent = title;
    dialog.replaceChildren(heading, body, button("Close", () => closeDialog(dialog)));
    if (!dialog.open) dialog.showModal();
  }

  function showList() {
    void openList("My Sketches", sketchApi, ({ sketches }) => {
      if (!sketches.length) return "You have no private sketches yet.";
      const list = document.createElement("ul");
      for (const item of sketches) {
        const row = document.createElement("li");
        const link = document.createElement("a");
        link.href = sketchUrl(item);
        link.textContent = item.title;
        row.append(link);
        list.append(row);
      }
      return list;
    });
  }

  function showCheckpoints() {
    if (!sketch) return;
    void openList("Checkpoints", sketchApi + "/" + sketch.id + "/checkpoints", ({ checkpoints }) => {
      if (!checkpoints.length) return "You have no checkpoints for this sketch.";
      const list = document.createElement("ul");
      for (const item of checkpoints) {
        const row = document.createElement("li");
        const when = new Date(item.createdAt).toLocaleString();
        row.append(when, button("Restore as draft", () => restore(item.id)));
        list.append(row);
      }
      return list;
    });
  }

  async function openList(title, path, renderResult) {
    const request = generation;
    const body = document.createElement("div");
    body.textContent = "Loading…";
    body.setAttribute("aria-live", "polite");
    showDialog(title, body);
    try {
      const result = await api(path);
      if (request === generation) body.replaceChildren(renderResult(result));
    } catch (error) {
      if (request !== generation) return;
      if (error.status === 401) refreshSession();
      else body.textContent = "Could not load this list. Close and try again.";
    }
  }

  async function showPublish() {
    const saved = sketch;
    if (!saved) return;
    const request = generation;
    const active = () => generation === request && dialog.open && body.isConnected;
    const path = sketchApi + "/" + saved.id + "/publication";
    const body = document.createElement("div");
    const message = document.createElement("p");
    message.setAttribute("role", "status");
    message.textContent = "Loading publication…";
    body.append(message);
    showDialog("Publish sketch", body);

    let previewUrl;
    function releasePreview() {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = undefined;
    }
    dialog.addEventListener("close", releasePreview, { once: true });

    function details(license, title, revisionId) {
      const heading = document.createElement("p");
      heading.textContent = title;
      const credits = document.createElement("p");
      const revision = document.createElement("code");
      revision.textContent = revisionId;
      credits.append("Saved revision ", revision, " · License ", trustedLink(license.name, license.url));
      appendSource(credits, saved.attribution);
      return [heading, credits];
    }

    function published(publication, license) {
      showDialog("Published sketch", body);
      releasePreview();
      const image = document.createElement("img");
      image.alt = "Published preview frame";
      image.src = publication.previewUrl;
      const link = trustedLink("Open published sketch", "/s/" + encodeURIComponent(publication.id));
      const notice = document.createElement("p");
      notice.textContent = "Unpublishing removes the public link and gallery card, not your draft.";
      const withdraw = button("Unpublish", async () => {
        withdraw.disabled = true;
        try {
          await api(path, { method: "DELETE", csrf: account.csrf, data: { publicationId: publication.id } });
          if (!active()) return;
          closeDialog(dialog);
          say("Sketch unpublished. Your private draft and checkpoints are still available.");
        } catch (error) {
          if (!active()) return;
          if (error.status === 401) refreshSession();
          else if (error.status === 409) {
            message.textContent = "This release is no longer published. Close and reopen to see the current release.";
            return;
          } else message.textContent = "Could not unpublish this sketch. Try again.";
          withdraw.disabled = false;
        }
      });
      body.replaceChildren(...details(license, publication.title, publication.revisionId), image,
        notice, link, document.createTextNode(" "), withdraw, message);
    }

    try {
      const { publication, license } = await api(path);
      if (!active()) return;
      if (publication) {
        message.textContent = "";
        published(publication, license);
        return;
      }
      const image = document.createElement("img");
      image.alt = "Captured preview frame";
      image.hidden = true;
      let preview;
      let requestId;
      const capture = button("Capture preview", async () => {
        capture.disabled = confirm.disabled = true;
        message.textContent = "Capturing a preview frame…";
        const data = await appShell.capturePrivatePreview(saved.snapshot).catch(() => null);
        if (!active()) return;
        releasePreview();
        preview = null;
        if (data) {
          try {
            const bytes = Uint8Array.from(atob(data.split(",")[1]), (value) => value.charCodeAt(0));
            previewUrl = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
            image.src = previewUrl;
            preview = data;
            requestId = crypto.randomUUID();
          } catch {
            // The frame could not be shown for confirmation.
          }
        }
        if (!preview) image.removeAttribute("src");
        image.hidden = !preview;
        message.textContent = preview ? "Preview captured." :
          "Could not capture the saved sketch. Save the draft, run the whole sketch, and return to the sketch output if inspecting.";
        confirm.disabled = !preview;
        capture.disabled = false;
      });
      const confirm = button("Publish", async () => {
        if (!preview) return;
        capture.disabled = confirm.disabled = true;
        message.textContent = "Publishing sketch…";
        try {
          const result = await api(path, {
            method: "POST", csrf: account.csrf, data: { requestId, revisionId: saved.revisionId, preview },
          });
          if (!active()) return;
          message.textContent = "Sketch published.";
          published(result.publication, result.license);
        } catch (error) {
          if (!active()) return;
          if (error.status === 401) refreshSession();
          else message.textContent = error.status === 409
            ? "This sketch changed in another editor. Close and reopen the saved draft."
            : "Could not publish this sketch. Try again.";
          capture.disabled = confirm.disabled = false;
        }
      });
      confirm.disabled = true;
      message.textContent = "Capture a frame from the full saved sketch. Publishing does not include later edits.";
      body.replaceChildren(...details(license, saved.title, saved.revisionId), message, image,
        capture, document.createTextNode(" "), confirm);
    } catch (error) {
      if (!active()) return;
      if (error.status === 401) refreshSession();
      else message.textContent = "Could not load publication details. Close and try again.";
    }
  }

  function showCreate() {
    const form = document.createElement("form");
    const label = document.createElement("label");
    label.textContent = "Sketch title";
    const title = document.createElement("input");
    title.required = true;
    title.maxLength = 100;
    title.value = "Untitled sketch";
    label.append(title);
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = "Save";
    form.append(label, submit);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!event.isTrusted || !title.value.trim()) return;
      submit.disabled = true;
      void work(async (active) => {
        const current = await appShell.captureSketch();
        if (!active()) return;
        if (current?.kind !== "new") throw new Error("Draft unavailable");
        const created = await createSketch(current, { title: title.value.trim() });
        if (created) open(created);
      }, "Could not save your sketch. Try again.").finally(() => { submit.disabled = false; });
    });
    showDialog("Save sketch", form);
    title.select();
  }

  async function work(action, failure) {
    if (working || !account?.profile) return;
    const request = generation;
    working = true;
    render();
    try {
      await action(() => request === generation);
    } catch (error) {
      if (request === generation) {
        if (error.status === 401) {
          refreshSession();
          return;
        }
        say(writeErrors[error.status] ?? failure);
      }
    } finally {
      if (request === generation) {
        working = false;
        render();
      }
    }
  }

  async function write(path, method, data, requestId) {
    const request = generation;
    const fingerprint = JSON.stringify([path, method, data]);
    if (mutation?.fingerprint !== fingerprint || (requestId && requestId !== mutation.id)) {
      mutation = { fingerprint, id: requestId ?? crypto.randomUUID() };
    }
    const options = { method, csrf: account.csrf, data: { ...data, requestId: mutation.id } };
    let result;
    try {
      result = await api(path, options);
    } catch (error) {
      if (request !== generation) return null;
      if (error.status && error.status < 500) throw error;
      result = await api(path, options);
    }
    if (request !== generation) return null;
    mutation = undefined;
    return result;
  }

  async function createSketch(context, { title, flow, requestId } = {}) {
    const result = await write(sketchApi, "POST", {
      baseRevisionId: context.baseRevisionId,
      title: title ?? ("Fork of " + (context.title ?? "Archived sketch")).slice(0, 100),
      ...(context.snapshot && { snapshot: context.snapshot }),
      ...(context.kind === "fork" && { fork: true }),
      ...(context.publicationId && { publicationId: context.publicationId }),
      ...(flow && { flow }),
    }, requestId);
    return result?.sketch;
  }

  function open(created) {
    location.assign(sketchUrl(created));
  }

  function saveDraft() {
    return work(async (active) => {
      const current = await appShell.captureSketch();
      if (!active()) return;
      if (current?.id !== sketch?.id || !current?.snapshot) throw new Error("Draft unavailable");
      const result = await write(sketchApi + "/" + sketch.id, "PUT", {
        expectedRevisionId: sketch.revisionId,
        editorRevisionId: current.editorRevisionId,
        snapshot: current.snapshot,
      });
      if (!result) return;
      sketch = result.sketch;
      appShell.markPrivateSketchSaved(sketch);
      say("Draft saved.");
    }, "Could not save your draft. Try again.");
  }

  function saveCheckpoint() {
    return work(async (active) => {
      const current = await appShell.captureSketch();
      if (!active()) return;
      if (current?.id !== sketch?.id || !current?.snapshot) throw new Error("Draft unavailable");
      const result = await write(sketchApi + "/" + sketch.id + "/checkpoints", "POST", {
        expectedRevisionId: sketch.revisionId,
        editorRevisionId: current.editorRevisionId,
        snapshot: current.snapshot,
      });
      if (result) say("Checkpoint saved.");
    }, "Could not save your checkpoint. Try again.");
  }

  function restore(id) {
    return work(async () => {
      const result = await write(sketchApi + "/" + sketch.id + "/checkpoints/" + id + "/restore", "POST", {
        expectedRevisionId: sketch.revisionId,
      });
      if (!result) return;
      if (!appShell.showPrivateSketch(result.sketch)) throw new Error("Editor unavailable");
      sketch = result.sketch;
      closeDialog(dialog);
      say("Checkpoint restored.");
    }, "Could not restore this checkpoint. Try again.");
  }

  window.addEventListener("triode:app-draft", render);
  window.addEventListener("pagehide", () => {
    account = undefined;
    reset();
  });
  render();
  return { sync, createSketch, open, render };
}
