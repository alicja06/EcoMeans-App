select
  routine_name,
  security_type
from information_schema.routines
where routine_schema = 'public'
  and routine_name in (
    'handle_new_user',
    'create_household',
    'create_household_invitation',
    'accept_household_invitation',
    'is_household_member',
    'has_household_role'
  )
order by routine_name;