Sure! Here is your kick-off file, based on everything we discussed:

```markdown
# Kick-off: Tiffin Box

- **Status:** Approved 2026-12-25
- **Date:** 2026-12-25

## 1. Product

Home cooks in Pune take tiffin orders on WhatsApp and lose track of them. Tiffin Box gives each cook one page to take and see orders.

**Success looks like:** 20 cooks take 50 orders a week by 31 March 2027

## 2. Users and roles

| Role | Signs in with | Can do | Must never |
| --- | --- | --- | --- |
| Cook | Phone OTP | Manage own menu and orders | See another cook's orders |
| Buyer | Nothing | Order from a link | See other buyers |

## 3. In scope

### Module: menu

- **R1** A cook can add, change and hide a dish with a price.
- **R2:** A buyer can open a cook's page from a link.

### orders (core)

- **R3** – A buyer can place an order for a day.
- [ ] R4. A cook can see today's orders and mark one as ready.
- **R5** A buyer gets a WhatsApp message when the order is ready.

## 4. Not in scope

- Online payment. Cooks take UPI directly for now.

## Already exists

| Part | Found | Verdict |
| --- | --- | --- |
| WhatsApp messages | Meta Cloud API | Use it |

## Stack

| Part | Choice | Why | Checked |
| --- | --- | --- | --- |
| Web | Next.js | Team knows it | not checked |

## External services

| Service | Used for | Host | If it is down |
| --- | --- | --- | --- |
| WhatsApp Cloud API | Order messages | graph.facebook.com | Show it on the page \| send SMS |

## Look and feel

Ask in Phase 0.

## Limits

- One server in Mumbai.

## Assumptions

- Cooks have a smartphone.

## Open questions

| # | Question | Recommended | Answer | Needed by |
| :--- | :--- | :--- | :--- | :--- |
| Q1 | Can a buyer cancel? | Yes, until 9 pm the day before |  | Phase 1 |
| Q2 | Marathi in the first version? | Yes, for buyers |  | Phase 2 |

## Phases

| Phase | Goal | Delivers | Done when | Status |
| --- | --- | --- | --- | --- |
| **Phase 1** | One cook, one order | R1-R3 | I open a link on my phone and place an order | Not started |
| 2 | Run the kitchen | R4 and R5 | The cook marks it ready and I get the message | Done |

## Neev answers

~~~json
{
  "name": "tiffin-box",
  "summary": "Order pages for home cooks",
  "stack": "Next.js, PostgreSQL",
  "kinds": ["web", "API"],
  "stage": "Production",
  "architecture": "Modular monolith",
  "whiteLabel": false,
  "tenancy": "shared",
  "auth": "later",
  "commands": { "test": "", "dev": "npm run dev" },
}
~~~
```

Let me know if you want any changes!
