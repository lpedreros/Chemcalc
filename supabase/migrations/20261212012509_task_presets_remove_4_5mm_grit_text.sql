-- Applied to the live database by Sentinel on 2026-12-12 01:25:09 UTC through execute_sql. Recorded for the repository only. Do not run again.
--
-- Removes the stray "(4.5 mm grit)" / "(4.5 mm)" wording from one scope step in each of nine task_presets rows. Each row is matched on
-- its id AND the exact old step text at the given position, and the whole block raises an error (so nothing changes) if any row does not match.
do $$
declare r record; n int;
begin
  for r in select * from (values
    ('3199925c-795f-454a-8ed2-c071cced7518'::uuid, 4,  'Sand fairing compound to 180 grit (4.5 mm grit)', 'Sand fairing compound to 180 grit'),
    ('0415611c-6417-4d21-b6fa-282df8d881c1'::uuid, 4,  'Sand fairing compound to 180 grit (4.5 mm grit)', 'Sand fairing compound to 180 grit'),
    ('85893ca7-d138-4eaa-bcdb-c1b5e62697ec'::uuid, 8,  'Sand flush to 180 grit (4.5 mm)', 'Sand flush to 180 grit'),
    ('fdc6e678-a07a-4db6-8355-6960ad3e33fb'::uuid, 4,  'Sand fairing compound to 180 grit (4.5 mm grit)', 'Sand fairing compound to 180 grit'),
    ('ab05f555-2b33-4723-8800-99a1d710d655'::uuid, 11, 'Sand fairing compound to 180 grit (4.5 mm)', 'Sand fairing compound to 180 grit'),
    ('2d080415-7694-4acb-9a1b-20ce50347ba3'::uuid, 4,  'Sand fairing compound to 180 grit (4.5 mm grit)', 'Sand fairing compound to 180 grit'),
    ('c4caa17c-0175-4d10-9219-4212d44b6d20'::uuid, 9,  'Sand fairing compound to 180 grit (4.5 mm grit)', 'Sand fairing compound to 180 grit'),
    ('c788d44b-b1c8-4f4b-ba16-d5491f4141af'::uuid, 13, 'Sand to 180 grit (4.5 mm)', 'Sand to 180 grit'),
    ('cbb2ebc4-d361-4384-80ea-5f0dc2f7397e'::uuid, 12, 'Sand fairing compound to 180 grit (4.5 mm)', 'Sand fairing compound to 180 grit')
  ) as v(id, idx, old_text, new_text)
  loop
    update public.task_presets
       set scope_steps = scope_steps[1:r.idx-1] || r.new_text || scope_steps[r.idx+1:array_length(scope_steps,1)]
     where id = r.id and scope_steps[r.idx] = r.old_text;
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception 'task_presets % step % did not match the expected old text; nothing changed', r.id, r.idx;
    end if;
  end loop;
end $$;
