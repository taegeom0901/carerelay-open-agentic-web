# CareRelay — the two-minute demo

Everything below happens on **https://taegeom0901.github.io/carerelay-open-agentic-web/** with
no key entered. The page has already run its first relay when you arrive, so the first thing on
screen is a finished settlement. Speak the bold lines; the stage directions are for your hands.

---

## The two-minute cut

### 0:00 – 0:15 · What it is

Open the page. Point at the headline.

> **"One hospital bill, four agents, and one question: what does the insurance actually pay?"**
>
> **"CareRelay carries a Korean medical bill through the four systems a patient normally walks
> between — the clinic, the records office, the pharmacy, and the insurer — and it shows the
> payout before anyone files a claim."**

### 0:15 – 0:40 · The bill that starts it

Point at the stage strip and the panel on the right.

> **"This is a ₩850,000 brain MRI at a hospital in Gangneung. Four stages are already done:
> the patient portal logged it, the hospital desk assembled the documents, the pharmacy had
> nothing to fill, and the insurer's review agent priced it."**
>
> **"The bill is ₩850,000. The policy pays ₩200,000."**

Pause on the bar under the settlement: the pale bar is the bill, the teal bar is what is paid,
the red line is the cap.

> **"That is a 4.25× gap, and it is not a mistake. It is the per-visit cap."**

### 0:40 – 1:10 · Where the money goes

Point at the settlement rows, top to bottom.

> **"The patient pays coinsurance on both halves: twenty percent of the covered part, thirty
> percent of the non-covered part, because Korea prices them differently. That is ₩230,000.
> Then a fixed ₩10,000 outpatient deductible. The insurer's share before caps is ₩610,000 —
> and the cap is ₩200,000."**
>
> **"So ₩410,000 of the insurer's share sits above the cap. That is exactly why the insurer
> issues a payment statement — 지급내역서 — and the relay says so on its own, from the numbers,
> not from a sentence in the page."**

### 1:10 – 1:35 · The paper is the story

Click the third bill: **Knee CT · ₩260,000 billed, referral lost**.

> **"Same relay, different failure. The clinic visit happened, the CT happened, but the referral
> letter did not survive the move."**
>
> **"Watch the document stage: the claim is held, not refused. The payout is already computed —
> ₩185,000 — and it waits behind one sheet of paper."**

Click **Attach** on the missing referral row.

> **"Attach it, and the relay resumes and finishes at the same ₩185,000. That is the whole
> design: a missing document is a delay with a number attached, not a mystery."**

### 1:35 – 1:50 · The counterparty is a real site

Scroll to **The insurer is a published agent too**. Then click **peer/** in the protocol card.

> **"The insurer is not a mock inside this page. This is its own agentic site, on its own
> network, publishing the policy: twenty and thirty percent coinsurance, the caps, the document
> rule."**
>
> **"CareRelay reads those files before it prices anything. Any agent on any origin can read the
> same files, and the origins the insurer lists can ask it to adjudicate through its action
> bridge — two reads, no writes."**

### 1:50 – 2:00 · The close

Back on the main page, point at **File the claim**.

> **"Filing is the one thing that cannot be undone, so the page — not the model — asks, and the
> call carries a version that goes stale if anything moved."**
>
> **"Both sites score 100 out of 100 on AgentGuard, our own audit engine. Nothing here touches a
> real insurer: it is a worked example of the relay, with every number traceable to the rule
> that produced it."**

---

## The 30-second cut

> **"A ₩850,000 MRI, four agents, one bill. The patient portal logs it, the hospital desk
> assembles the documents, the pharmacy fills the prescription, the insurer prices it."**
>
> **"Coinsurance on both halves, a fixed deductible, and then a ₩200,000 per-visit cap. The
> policy pays ₩200,000 and leaves ₩650,000 with the patient — and the relay says why, because
> the cap is the reason."**
>
> **"Lose the referral letter and the claim is held with the payout already computed. Attach it
> and it finishes. The insurer is its own published agent site; CareRelay reads its policy, and
> both score 100 out of 100 on AgentGuard. Nothing is filed with a real insurer."**

---

## If something goes wrong on stage

| What you see | What to say | What to do |
| --- | --- | --- |
| "bundled fallback" on the peer card | "The page reads the insurer's published policy; if that read fails it falls back to the same policy in this bundle, and the chip says which one is in force." | Press **Re-read the insurer**. |
| The assistant says it needs a key | "The relay runs without a model; the chat needs the visitor's own provider key." | Skip the chat; everything else works. |
| The settlement is empty | "The payout appears when the document stage runs." | Press **▶ Run the relay**. |

## Numbers to have in your head

| | MRI | Asthma | Knee CT | Custom |
| --- | ---: | ---: | ---: | ---: |
| Billed | ₩850,000 | ₩68,000 | ₩260,000 | ₩300,000 |
| Coinsurance | ₩230,000 | ₩15,200 | ₩65,000 | ₩72,000 |
| Deductible | ₩10,000 | ₩10,000 | ₩10,000 | ₩10,000 |
| Insurer share | ₩610,000 | ₩42,800 | ₩185,000 | ₩218,000 |
| Pays | ₩200,000 | ₩42,800 | ₩0 → ₩185,000 | ₩200,000 |
| Patient carries | ₩650,000 | ₩25,200 | ₩260,000 → ₩75,000 | ₩100,000 |
