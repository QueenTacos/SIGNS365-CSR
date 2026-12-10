-- Advisor follow-up: answer/status helpers run with the caller's rights, so RLS applies when called directly over the API.
alter function public.filing_answers(public.filings, public.tickets) security invoker;
alter function public.filing_status(public.filings, public.tickets) security invoker;
grant execute on function private.money_txt(numeric), private.jnull(jsonb), private.answer_source_fields() to authenticated;
