# AI Usage Disclosure

AI coding assistants were used to accelerate scoping, architecture, multilingual template/intent engineering, TMS client hardening, evaluation harness creation, UI implementation, tests, and documentation.

At runtime, **Relay NDR Rescue operates deterministic-first with zero required external LLM calls**:
- Local regex + n-gram similarity + structured address/date/slot extraction achieve **300/300** on the official sample conversation pack at **₹0.00** external model fee.
- An optional `domain/llm.ts` fallback classifier is included for unfamiliar expressions when `OPENAI_API_KEY` is explicitly configured; it strictly redacts phone numbers, emails, unit numbers, pincodes, OTP/CVV codes, and API keys (`maskForLlm`) before making a request, and can only suggest an intent topic (never authorize TMS writes or send free-form promises).
