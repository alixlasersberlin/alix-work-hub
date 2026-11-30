CREATE OR REPLACE FUNCTION public.alixdocs_feedback_autolearn()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare
  n bigint;
  v_secret text;
begin
  select count(*) into n from public.alixdocs_match_feedback;
  if n % 25 = 0 then
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'CRON_SECRET' limit 1;
    if v_secret is not null then
      perform net.http_post(
        url:='https://xmrmkgfgpoundfwhnxfs.supabase.co/functions/v1/alixdocs-learn-rules',
        headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_secret,'x-cron-secret',v_secret),
        body:=jsonb_build_object('since_days',60,'trigger','autolearn','count',n)
      );
    end if;
  end if;
  return new;
exception when others then
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION public.alixsmart_emit(_event text, _data jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_secret text;
BEGIN
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'CRON_SECRET' LIMIT 1;
  IF v_secret IS NULL THEN RETURN; END IF;
  PERFORM net.http_post(
    url := 'https://xmrmkgfgpoundfwhnxfs.supabase.co/functions/v1/alixsmart-emit',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_secret,'x-cron-secret',v_secret),
    body := jsonb_build_object('event',_event,'data',_data)
  );
EXCEPTION WHEN OTHERS THEN
  RETURN;
END;
$$;

CREATE OR REPLACE FUNCTION public.tg_ac_conv_automation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_secret text;
BEGIN
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'CRON_SECRET' LIMIT 1;
  IF v_secret IS NULL THEN RETURN NEW; END IF;
  PERFORM net.http_post(
    url := 'https://xmrmkgfgpoundfwhnxfs.supabase.co/functions/v1/ac-automation-run',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_secret,'x-cron-secret',v_secret),
    body := jsonb_build_object('event','conversation.created','conversation_id', NEW.id,'tenant_id', NEW.tenant_id)
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.tg_ac_messages_automation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_secret text;
BEGIN
  IF NEW.direction::text = 'inbound' AND COALESCE(NEW.is_internal_note, false) = false THEN
    SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'CRON_SECRET' LIMIT 1;
    IF v_secret IS NOT NULL THEN
      PERFORM net.http_post(
        url := 'https://xmrmkgfgpoundfwhnxfs.supabase.co/functions/v1/ac-automation-run',
        headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_secret,'x-cron-secret',v_secret),
        body := jsonb_build_object('event','message.received','message_id', NEW.id, 'conversation_id', NEW.conversation_id, 'body', NEW.body, 'channel_id', NEW.channel_id, 'tenant_id', NEW.tenant_id)
      );
    END IF;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_alixdocs_sign_return()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare
  v_secret text;
begin
  if new.alixdocs_document_id is not null
     and new.status in ('signiert','abgeschlossen','completed','signed')
     and (old.status is distinct from new.status) then
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'CRON_SECRET' limit 1;
    if v_secret is not null then
      perform net.http_post(
        url := 'https://xmrmkgfgpoundfwhnxfs.supabase.co/functions/v1/alixdocs-sign-return',
        headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_secret,'x-cron-secret',v_secret),
        body := jsonb_build_object('sig_request_id', new.id)
      );
    end if;
  end if;
  return new;
exception when others then
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION public.trg_ticket_notify_user_email()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_secret text;
BEGIN
  IF NEW.kind NOT IN ('assigned','mention','new_customer_message','sla_breach','handover','escalation') THEN
    RETURN NEW;
  END IF;
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'CRON_SECRET' LIMIT 1;
  IF v_secret IS NULL THEN RETURN NEW; END IF;
  PERFORM net.http_post(
    url := 'https://xmrmkgfgpoundfwhnxfs.supabase.co/functions/v1/ticket-user-notify',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_secret,'x-cron-secret',v_secret),
    body := jsonb_build_object('notification_id', NEW.id)
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;