
-- =====================================================
-- 1. Wersjonowanie rekordów
-- =====================================================

ALTER TABLE public.households
ADD COLUMN IF NOT EXISTS row_version bigint NOT NULL DEFAULT 1;

ALTER TABLE public.tasks
ADD COLUMN IF NOT EXISTS row_version bigint NOT NULL DEFAULT 1;

ALTER TABLE public.shopping_items
ADD COLUMN IF NOT EXISTS row_version bigint NOT NULL DEFAULT 1;


-- =====================================================
-- 2. Automatyczne zwiększanie wersji
-- =====================================================

CREATE OR REPLACE FUNCTION public.increment_row_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.row_version := OLD.row_version + 1;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS households_increment_version
ON public.households;

CREATE TRIGGER households_increment_version
BEFORE UPDATE ON public.households
FOR EACH ROW
EXECUTE FUNCTION public.increment_row_version();

DROP TRIGGER IF EXISTS tasks_increment_version
ON public.tasks;

CREATE TRIGGER tasks_increment_version
BEFORE UPDATE ON public.tasks
FOR EACH ROW
EXECUTE FUNCTION public.increment_row_version();

DROP TRIGGER IF EXISTS shopping_items_increment_version
ON public.shopping_items;

CREATE TRIGGER shopping_items_increment_version
BEFORE UPDATE ON public.shopping_items
FOR EACH ROW
EXECUTE FUNCTION public.increment_row_version();


-- =====================================================
-- 3. Sprawdzanie dostępu do kanału gospodarstwa
-- =====================================================

CREATE OR REPLACE FUNCTION public.can_access_household_realtime_topic()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN (SELECT realtime.topic())
      ~ '^household:[0-9a-fA-F-]{36}$'
    THEN public.is_household_member(
      substring((SELECT realtime.topic()) FROM 11)::uuid
    )
    ELSE false
  END;
$$;

REVOKE ALL ON FUNCTION
public.can_access_household_realtime_topic()
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
public.can_access_household_realtime_topic()
TO authenticated;


-- =====================================================
-- 4. Polityka prywatnego kanału
-- =====================================================

DROP POLICY IF EXISTS
"Household members can receive realtime broadcasts"
ON realtime.messages;

CREATE POLICY
"Household members can receive realtime broadcasts"
ON realtime.messages
FOR SELECT
TO authenticated
USING (
  extension = 'broadcast'
  AND (SELECT public.can_access_household_realtime_topic())
);


-- =====================================================
-- 5. Funkcja wysyłająca zdarzenia
-- =====================================================

CREATE OR REPLACE FUNCTION public.broadcast_household_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  row_data jsonb;
  target_household_id uuid;
  target_record_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    row_data := to_jsonb(OLD);
  ELSE
    row_data := to_jsonb(NEW);
  END IF;

  IF TG_TABLE_NAME = 'households' THEN
    target_household_id := (row_data ->> 'id')::uuid;
  ELSE
    target_household_id := (row_data ->> 'household_id')::uuid;
  END IF;

  target_record_id := (row_data ->> 'id')::uuid;

  PERFORM realtime.send(
    jsonb_build_object(
      'table', TG_TABLE_NAME,
      'operation', TG_OP,
      'record_id', target_record_id,
      'client_id', row_data ->> 'client_id',
      'row_version', row_data ->> 'row_version'
    ),
    'household_change',
    'household:' || target_household_id::text,
    true
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;


-- =====================================================
-- 6. Triggery Broadcast
-- =====================================================

DROP TRIGGER IF EXISTS households_broadcast_changes
ON public.households;

CREATE TRIGGER households_broadcast_changes
AFTER INSERT OR UPDATE OR DELETE ON public.households
FOR EACH ROW
EXECUTE FUNCTION public.broadcast_household_change();


DROP TRIGGER IF EXISTS tasks_broadcast_changes
ON public.tasks;

CREATE TRIGGER tasks_broadcast_changes
AFTER INSERT OR UPDATE OR DELETE ON public.tasks
FOR EACH ROW
EXECUTE FUNCTION public.broadcast_household_change();


DROP TRIGGER IF EXISTS task_history_broadcast_changes
ON public.task_history;

CREATE TRIGGER task_history_broadcast_changes
AFTER INSERT OR UPDATE OR DELETE ON public.task_history
FOR EACH ROW
EXECUTE FUNCTION public.broadcast_household_change();


DROP TRIGGER IF EXISTS shopping_items_broadcast_changes
ON public.shopping_items;

CREATE TRIGGER shopping_items_broadcast_changes
AFTER INSERT OR UPDATE OR DELETE ON public.shopping_items
FOR EACH ROW
EXECUTE FUNCTION public.broadcast_household_change();
