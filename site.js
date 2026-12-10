// Mounts the assistant inside the page. Load it with:
//   <script type="module" src="site.js"></script>
// The page needs the mount markup from the assistant section of index.html.
// reviewDetails() below uses App, the class app.js exports. This is the URL index.html
// loads it from, so both share the one page object.
import {App} from "./app.js";
import {ChatFollow} from "./chat-follow.js";
import {won} from "./relay.js";

/**
 * Boots the browser runtime in the page's assistant section.
 *
 * It points the runtime at this folder, so the manifest, the network and the actions load
 * from the same place as the page. Before an irreversible action it shows its own dialog,
 * written for the visitor.
 */
export class AssistantMount {
  /**
   * The first chat message once the visitor has a key: what the assistant can do here.
   */
  static GREETING = "I can walk you through any stage of the relay, tell you what the insurer pays on a bill and why the gap is what it is, attach a missing document, or run a relay with your numbers. Filing a claim and revoking the relay are final, so I ask you first. I send nothing to an insurer.";

  /**
   * The confirmation dialog's words for each irreversible action.
   */
  static DIALOGS = {
    "submit_insurance_claim": {
      title: "File this claim?",
      sentence: "This records the claim as filed in this browser and closes the relay. A filed claim cannot be reopened or revoked, and nothing is sent to a real insurer.",
      confirm: "File the claim",
      decline: "Not yet",
    },
    "revoke_care_relay": {
      title: "Revoke this relay?",
      sentence: "This closes the relay for good. The stages already taken stay as a record, and the relay cannot be reopened.",
      confirm: "Revoke the relay",
      decline: "Keep the relay",
    },
  };

  /**
   * Boot the runtime and report the result in the status line.
   *
   * @return The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      // Load the runtime here, so a missing or broken runtime is reported too.
      const {boot} = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      // The page's own buttons ask through the same dialog as the assistant.
      App.page.askForConsent = (action, args) => AssistantMount.ask(action, args);
      // The chat grows with the page, so the page scrolls to show new messages.
      ChatFollow.start(document.querySelector("#agent-app"));
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = needsKey
        ? "The assistant needs your AI provider key. Add it in AI model settings below; the relay above works without it."
        : "Assistant connected to this page.";
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = "The assistant could not load. The relay and every payout above still work.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * Tell whether the chat needs the visitor's key before it can answer. This is the same
   * test as the runtime's "API key required" badge in runtime/ui.js.
   *
   * @param engine The runtime's engine.
   * @return True when the site uses a real model, does not pay for it, and has no key.
   */
  static needsKey(engine) {
    return !engine.mockLLM
      && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  /**
   * Replace the runtime's general first chat message with GREETING.
   */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  /**
   * Ask the visitor to confirm actions before they run.
   *
   * @param items The actions waiting for confirmation, each with action, origin, effect
   *   and arguments.
   * @return True when the visitor confirms.
   * @raises Error The site's reason, when its own check refuses the action.
   */
  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`);
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /**
   * Ask the visitor about one irreversible action of this page, through its dialog.
   *
   * @param action The action name.
   * @param args Its arguments.
   * @return {Promise<boolean>} True when the visitor confirms.
   * @raises Error The site's reason, when its own check refuses the action.
   */
  static ask(action, args) {
    const item = {action: action, origin: new URL(document.URL).origin, effect: "irreversible", arguments: args};
    const content = AssistantMount.dialogContent(item);
    if (content.refusal) {
      return Promise.reject(new Error(content.refusal));
    }
    return new Promise(AssistantMount.openDialog.bind(null, content));
  }

  /**
   * Ask the visitor, with the runtime's consent card, whether to contact a partner site.
   *
   * @param info What the card shows.
   * @return The card's answer, unchanged.
   */
  static async consent(info) {
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    return decision;
  }

  /**
   * Name the newest consent card after its title, for screen readers.
   */
  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) {
      return;
    }
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * Work out what the dialog says for one action: its words, the readable details and the
   * exact call.
   *
   * @param item An action waiting for confirmation.
   * @return The dialog content.
   */
  static dialogContent(item) {
    let details = {};
    try {
      details = AssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details: details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  /**
   * Give the readable details of the irreversible action, from the page's own read-only
   * check, so no rule is copied here.
   *
   * @param action The action name.
   * @param args The action's arguments.
   * @return Details by label, {refusal: reason}, or {} when the action has none.
   */
  static reviewDetails(action, args) {
    if (action === "submit_insurance_claim") {
      const check = App.page.checkSubmitClaim(args);
      if (!check.ok) {
        return {refusal: check.reason};
      }
      return {
        "Hospital": check.hospital,
        "Patient": check.patient,
        "Billed": won(check.total),
        "Insurer pays": won(check.payable),
        "Per-visit cap": won(check.cap),
        "Documents on file": check.documents.join(", "),
        "Can it be undone?": "No. A filed claim cannot be reopened or revoked.",
        "Sent anywhere?": "No. It is recorded in this browser only.",
      };
    }
    if (action === "revoke_care_relay") {
      const check = App.page.checkRevokeRelay(args);
      if (!check.ok) {
        return {refusal: check.reason};
      }
      return {
        "Relay": check.title,
        "State now": check.status,
        "Stages taken": String(check.stages),
        "Can it be undone?": "No. The relay closes and cannot be reopened.",
      };
    }
    return {};
  }

  /**
   * Open the confirmation dialog.
   *
   * @param content What the dialog says, from dialogContent().
   * @param resolve Receives true when the visitor confirms, and false otherwise.
   */
  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    dialog.append(heading, sentence);
    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);
    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        description.textContent = String(value);
        list.append(term, description);
      }
      dialog.append(list);
    } else {
      exact.open = true;
    }
    const confirmButton = document.createElement("button");
    confirmButton.className = "primary";
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
    const declineButton = document.createElement("button");
    declineButton.className = "ghost assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
    dialog.addEventListener("close", AssistantMount.finishDialog.bind(null, dialog, resolve));
    dialog.append(exact, confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
  }

  /**
   * Remove the closed dialog and report the visitor's choice.
   */
  static finishDialog(dialog, resolve) {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  }

  /**
   * Put focus back in the chat input when a dialog or the consent card left it on the body.
   */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

// Boot only in a browser. Node tests import this file to check the dialog's words.
if (typeof window !== "undefined") {
  await AssistantMount.start();
}
