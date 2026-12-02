# Supabase SQL – źródło prawdy i inwentaryzacja

## Źródło prawdy

`supabase/migrations/` jest jedynym źródłem zmian wdrażanych na bazie. Nowe zmiany SQL dodajemy jako kolejne migracje; wdrożonych migracji nie edytujemy.

| Plik | Zakres |
|---|---|
| `20261125000000_initial_schema.sql` | Bazowy schemat, RLS, triggery i funkcje z SQL Editora; bez zapytań diagnostycznych i porzuconych wersji pośrednich |
| `20261126152000_prepare_account_deletion.sql` | Przygotowanie usuwania konta |
| `20261126162000_household_invitations_and_assignments.sql` | Właściciel gospodarstwa, kody zaproszeń i przypisania |
| `20261127120000_household_write_rpcs.sql` | Aktualne RPC i kontrola bezpośrednich zapisów |
| `20261201120000_bind_account_deletion_status_to_user.sql` | Powiązanie odczytu statusu usuwania z UID operacji i poprawne przekazanie roli właściciela podczas usuwania konta |
| `20261201130000_reconcile_production_account_deletion.sql` | Transakcyjne uzgodnienie FK, RPC, triggerów i uprawnień usuwania konta dla istniejącej bazy |

Bazowa migracja zachowuje końcowy schemat z historycznych skryptów 01–25. Kolejne migracje stosują zmiany późniejsze. Aktualne funkcje zapisu są zebrane w `20261127120000_household_write_rpcs.sql`; zawiera również poprawkę `created_by` przy zapisie planu, ochronę usuwania zadań i obsługę usuniętego autora historii.

## Archiwum

`supabase/archive/sql-editor/` to historyczne kopie źródłowe. Nie uruchamiać ich ponownie i nie używać do nowych wdrożeń. Skrypty diagnostyczne i wcześniejsze wersje funkcji pozostały w archiwum, ale nie są wykonywane jako migracje.

## Wdrażanie i istniejąca baza

- Sama obecność migracji lokalnie nie potwierdza, że została zastosowana na zdalnym projekcie.
- `20261125000000_initial_schema.sql` jest bazą dla nowej, pustej bazy i ma wcześniejszy numer niż pozostałe migracje.
- Na istniejącej bazie, gdzie skrypty były już uruchamiane ręcznie, nie wolno po prostu wykonać `db push`: najpierw trzeba porównać schemat z bazą bazową. Dopiero po potwierdzeniu zgodności można oznaczyć bazową migrację jako już zastosowaną. Nie naprawiać zdalnej historii migracji w ciemno.
- Migracja lokalna nie została uruchomiona na zdalnym Supabase. Przed wdrożeniem należy zrobić kopię bazy i sprawdzić historię migracji oraz różnice schematu.
- `household_invitations` to starszy mechanizm, a `household_invite_codes` to aktualny. Stare obiekty zachowano dla zgodności z istniejącymi danymi; nie są używane przez aktualne API aplikacji.

