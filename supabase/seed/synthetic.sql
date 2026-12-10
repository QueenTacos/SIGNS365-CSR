-- FICTIONAL test data only. Run in the DEV project after the owner account exists:
--   select set_config('request.jwt.claims', json_build_object('sub', '<owner uuid>')::text, false);  then this file.
-- Every record is clearly fake (customers "Test Customer NN", orders 9000xxxxx).
do $$
declare
  i int; v jsonb; tid uuid; fid uuid;
  mats text[] := array['BANNER','RIGID','ADHESIVE','HANDHELD','MAGNET','APPAREL','STAKES'];
  descs text[] := array['13oz banner 3x8','Coroplast 18x24 yard sign','3M IJ35C wall decal','Handheld DS 4x9','Vehicle magnet 12x24','DTF transfer','Step stakes 10x30'];
  prods text[] := array['13OZ','CORO','3MIJ35C','HANDHELD DS','VEHICLE MAGNET','DTF','STEP STAKES'];
  issues text[] := array['Late','Damaged in transit','Not received','Missing contents','Print/size issue','Wrong files'];
  m int;
begin
  for i in 1..30 loop
    m := 1 + (i % 7);
    v := public.create_ticket(
      (900100 + i)::text,
      lpad((9000000 + (i % 24))::text, 10, '0'),     -- leading zeros; some orders shared by two tickets
      jsonb_strip_nulls(jsonb_build_object(
        'customer_contact', 'Test Customer ' || lpad(i::text, 2, '0'),
        'opened_on', case when i % 11 = 0 then null else (date '2026-10-01' + i * 2)::text end,
        'opened_time', case when i % 3 = 0 then null else '09:' || lpad((i % 60)::text, 2, '0') end,
        'ticket_status', case when i % 4 = 0 then 'Open' else 'Closed' end,
        'material_type', case when i % 13 = 0 then null else mats[m] end,
        'material', descs[m],
        'issue', issues[1 + (i % 6)],
        'fault', case i % 5 when 0 then 'FedEx Error' when 1 then 'Production error' when 2 then 'Possible FedEx' when 3 then 'Customer file' else null end,
        'resolution', case i % 3 when 0 then 'Reprint sent' when 1 then 'Refund offered' else 'Credit issued' end,
        'affected_product_cost', case when i % 6 = 0 then null else (20 + i * 3.25)::numeric(12,2)::text end,
        'actual_shipping_cost', case when i % 5 = 0 then (12 + i)::numeric(12,2)::text else null end,
        'customer_shipping', case when i % 2 = 0 then '14.95' else null end,
        'original_tracking', case when i % 4 = 1 then null else '00' || (77700000000 + i)::text end,
        'shipping_methods', case when i % 2 = 0 then jsonb_build_array('OVERNIGHT') else jsonb_build_array('FREIGHT') end,
        'point_of_contact', case i % 4 when 0 then 'EMAIL' when 1 then 'PHONE' when 2 then 'MC' else null end
      )), '{}', 'seed-ticket-' || i);
    tid := (v->>'id')::uuid;
    perform public.append_note(tid, 'Synthetic note for testing — fictional ticket ' || (900100 + i), 'seed-note-' || i);

    if i % 2 = 0 then   -- LIMITS filing
      fid := (public.create_filing(tid, 'limits', 'seed-lim-' || i)->>'id')::uuid;
      perform public.update_record('filing', fid, 1, jsonb_strip_nulls(jsonb_build_object(
        'limits_resolution', case i % 3 when 0 then 'REPRINT' when 1 then 'REFUND' else 'DISCOUNT/CREDIT' end,
        'reprint_refund_value', case when i % 3 <> 2 then (20 + i * 3.25)::numeric(12,2)::text end,
        'limits_shipping_cost', case when i % 3 <> 2 then '14.95' end,
        'discount_value', case when i % 3 = 2 then '25.00' end,
        'total_order_value', case when i % 3 = 2 and i % 4 = 0 then '64.95' end,
        'products', case when i % 13 <> 0 then jsonb_build_array(prods[m]) end,
        'problem', case when i % 6 = 0 then 'LATE' when i % 6 = 2 then 'DAMAGED' end,
        'fault', case when i % 5 = 0 then 'FEDEX' when i % 5 = 1 then 'PRODUCTION' end,
        'approval', case when i % 8 = 0 then 'Other' when i % 6 = 0 then 'ME' end,
        'approval_initials', case when i % 8 = 0 then 'JD' end
      )), '{}', '{}', 'Synthetic seed', 'seed-lim-u-' || i);
    end if;
    if i % 5 = 0 then   -- Claims filing (FedEx Error tickets)
      fid := (public.create_filing(tid, 'claim', 'seed-clm-' || i)->>'id')::uuid;
      perform public.update_record('filing', fid, 1, jsonb_strip_nulls(jsonb_build_object(
        'line_numbers', '1', 'affected_qty', '1',
        'products', case when i % 13 <> 0 then jsonb_build_array(prods[m]) end,
        'claim_issue', case when i % 10 = 0 then 'DAMAGED' else 'LATE' end,
        'claim_eligibility', case when i % 10 = 0 then 'CONFIRMED' end
      )), '{}', '{}', 'Synthetic seed', 'seed-clm-u-' || i);
    end if;
  end loop;
  -- One order-only record and one historical conflict.
  perform public.create_ticket(null, '0009000099', '{"customer_contact":"Test Customer (order only)"}', '{}', 'seed-order-only');
  insert into public.field_conflicts(ticket_id, order_number, field, selected_value, alternatives)
  values ('900105', '0009000005', 'actual_shipping_cost', '17.00', 'Source A: 17.00 | Source B: 19.40');
end $$;
