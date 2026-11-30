
-- 1. Dodawanie pozycji lub aktualizacja istniejącej.
-- NULL expected_version = nowa pozycja.
-- Wartość row_version = aktualizacja.

CREATE OR REPLACE FUNCTION public.save_shopping_item(
  p_household_id uuid,
  p_client_id text,
  p_expected_version bigint,
  p_item jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_item public.shopping_items%ROWTYPE;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Brak zalogowanego użytkownika';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'Brak dostępu do gospodarstwa';
  END IF;

  IF p_client_id IS NULL OR btrim(p_client_id) = '' THEN
    RAISE EXCEPTION 'Brak identyfikatora pozycji';
  END IF;

  IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' THEN
    RAISE EXCEPTION 'Nieprawidłowe dane pozycji';
  END IF;

  IF NULLIF(btrim(p_item->>'name'), '') IS NULL THEN
    RAISE EXCEPTION 'Nazwa produktu jest wymagana';
  END IF;

  IF p_expected_version IS NULL THEN
    SELECT *
    INTO v_item
    FROM public.shopping_items
    WHERE household_id = p_household_id
      AND client_id = p_client_id
    FOR UPDATE;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'already_exists',
        'id', v_item.id,
        'client_id', v_item.client_id,
        'row_version', v_item.row_version
      );
    END IF;

    INSERT INTO public.shopping_items (
      household_id,
      client_id,
      created_by,
      name,
      product_id,
      bought
    )
    VALUES (
      p_household_id,
      p_client_id,
      v_user_id,
      p_item->>'name',
      p_item->>'product_id',
      COALESCE((p_item->>'bought')::boolean, false)
    )
    RETURNING * INTO v_item;

    RETURN jsonb_build_object(
      'status', 'created',
      'id', v_item.id,
      'client_id', v_item.client_id,
      'row_version', v_item.row_version
    );
  END IF;

  SELECT *
  INTO v_item
  FROM public.shopping_items
  WHERE household_id = p_household_id
    AND client_id = p_client_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pozycja listy zakupów nie istnieje';
  END IF;

  IF v_item.row_version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  UPDATE public.shopping_items
  SET
    name = p_item->>'name',
    product_id = CASE
      WHEN p_item ? 'product_id' THEN p_item->>'product_id'
      ELSE v_item.product_id
    END,
    bought = CASE
      WHEN p_item ? 'bought' THEN (p_item->>'bought')::boolean
      ELSE v_item.bought
    END
  WHERE id = v_item.id
  RETURNING * INTO v_item;

  RETURN jsonb_build_object(
    'status', 'updated',
    'id', v_item.id,
    'client_id', v_item.client_id,
    'row_version', v_item.row_version
  );
END;
$$;


-- 2. Usunięcie pojedynczej pozycji z kontrolą wersji.

CREATE OR REPLACE FUNCTION public.delete_shopping_item(
  p_household_id uuid,
  p_client_id text,
  p_expected_version bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_item public.shopping_items%ROWTYPE;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Brak zalogowanego użytkownika';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'Brak dostępu do gospodarstwa';
  END IF;

  SELECT *
  INTO v_item
  FROM public.shopping_items
  WHERE household_id = p_household_id
    AND client_id = p_client_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'already_deleted');
  END IF;

  IF v_item.row_version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  DELETE FROM public.shopping_items
  WHERE id = v_item.id;

  RETURN jsonb_build_object(
    'status', 'deleted',
    'client_id', v_item.client_id
  );
END;
$$;


-- 3. Jednoczesne usunięcie wszystkich kupionych pozycji.
-- Usuwamy wyłącznie rekordy z bought = true.
-- Nowe i niezaznaczone pozycje pozostają bez zmian.

CREATE OR REPLACE FUNCTION public.clear_bought_shopping_items(
  p_household_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_deleted_count integer;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Brak zalogowanego użytkownika';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'Brak dostępu do gospodarstwa';
  END IF;

  DELETE FROM public.shopping_items
  WHERE household_id = p_household_id
    AND bought = true;

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'status', 'cleared',
    'deleted_count', v_deleted_count
  );
END;
$$;


-- 4. Uprawnienia.

REVOKE ALL ON FUNCTION public.save_shopping_item(
  uuid, text, bigint, jsonb
) FROM PUBLIC, anon;

REVOKE ALL ON FUNCTION public.delete_shopping_item(
  uuid, text, bigint
) FROM PUBLIC, anon;

REVOKE ALL ON FUNCTION public.clear_bought_shopping_items(
  uuid
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.save_shopping_item(
  uuid, text, bigint, jsonb
) TO authenticated;

GRANT EXECUTE ON FUNCTION public.delete_shopping_item(
  uuid, text, bigint
) TO authenticated;

GRANT EXECUTE ON FUNCTION public.clear_bought_shopping_items(
  uuid
) TO authenticated;
