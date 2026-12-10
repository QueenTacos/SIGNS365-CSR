-- Official form parameters. Exact spellings from the build spec — do not edit casually.

insert into public.material_types(code, form_label, sort_order) values
  ('BANNER','BANNER PRODUCTS',1),
  ('RIGID','RIGID PRODUCTS',2),
  ('ADHESIVE','ADHESIVE PRODUCTS',3),
  ('HANDHELD','PAPER PRODUCTS',4),
  ('MAGNET','MAGNET PRODUCTS',5),
  ('APPAREL','APPAREL PRODUCTS',6),
  ('STAKES','MISC PRODUCTS',7);

insert into public.product_catalog(material_type, product, sort_order, requires_description)
select m, p, ord, (m = 'RIGID' and p = 'Other')
from (values
  ('BANNER', array['13OZ','15OZ','18OZ','18OZ DS','CANVAS','ECONOSTAND','HDPE','MESH','NO CURL','POSTER']),
  ('RIGID', array['ACRYLIC','ALUMINUM','BACKLIT','CORO','FOAMCORE','JBOND','POLYAIR','POLYSTYRENE','PVC','Other']),
  ('ADHESIVE', array['3MIJ35C','3MIJ180C','BOOTPRINT','CLING - GF207','CLING - GF208','DRY ERASE','DUALVIEW SS','DUALVIEW DS','FOOTPRINT','GF203OAPAE','GF830','LOW WALL TAC','ORAJET CLEAR','ONE WAY - 50/50','ONE WAY - 70/30','REFLECTIVE']),
  ('HANDHELD', array['HANDHELD SS','HANDHELD DS','HARD CARDS .025"','HARD CARDS .04"']),
  ('MAGNET', array['CUSTOM MAGNET','VEHICLE MAGNET']),
  ('APPAREL', array['DTF','T-SHIRTS']),
  ('STAKES', array['CUSTOM BRANDED PRODUCT CATALOG','PRODUCT CATALOG','HEAVY DUTY STEP STAKES','STANDOFFS SILVER','STANDOFFS BLACK','STEP STAKES'])
) as c(m, prods), unnest(prods) with ordinality as u(p, ord);

insert into public.option_lists(list_name, value, sort_order)
select l, v, ord from (values
  ('claim_issue',       array['DAMAGED','LATE','NOT RECEIVED','MISSING CONTENTS','Other']),
  ('shipping_method',   array['FREIGHT','OVERNIGHT']),
  ('point_of_contact',  array['MC','PHONE','EMAIL','LOCAL PICKUP']),
  ('limits_resolution', array['REPRINT','REFUND','DISCOUNT/CREDIT']),
  ('limits_problem',    array['CUTTING','DAMAGED','FILE ISSUE','INCORRECT ORDER','LATE','MISSING','N/A','PRINT/SIZE ISSUE','SAMPLES','SQIN $','WRONG FILES']),
  ('limits_fault',      array['CUSTOMER SERVICE','CUSTOMER','FLIGHT CHECK','FEDEX','PRODUCTION','SITE']),
  ('approval',          array['ME','Other']),
  ('claim_eligibility', array['CONFIRMED','NEEDS REVIEW']),
  ('ticket_status',     array['Open','Closed','Waiting for Customer','Research','Not in screenshots','OPEN — credit requested']),
  ('resolution_status', array['OFFERED','ACCEPTED','COMPLETED','DECLINED'])
) as x(l, vals), unnest(vals) with ordinality as u(v, ord);

-- ------------------------------------------------------------ field definitions
insert into public.field_defs(entity, field, label, ftype, list_name, kinds, sort_order) values
  -- tickets (master record)
  ('ticket','order_number','Original Order #','digits',null,null,1),
  ('ticket','customer_contact','Customer / Contact','text',null,null,2),
  ('ticket','opened_on','Opened (date)','date',null,null,3),
  ('ticket','opened_time','Opened (time)','time',null,null,4),
  ('ticket','ticket_status','Ticket Status','list','ticket_status',null,5),
  ('ticket','closed_on','Closed (date)','date',null,null,6),
  ('ticket','material_type','Material Type','material',null,null,7),
  ('ticket','material','Material','text',null,null,8),
  ('ticket','line_size_qty','Line / Size / Qty','text',null,null,9),
  ('ticket','issue','Issue','text',null,null,10),
  ('ticket','fault','Fault (internal)','text',null,null,11),
  ('ticket','resolution','Resolution (internal)','text',null,null,12),
  ('ticket','reprint_order','Reprint Order','text',null,null,13),
  ('ticket','delivery','Delivery','text',null,null,14),
  ('ticket','order_subtotal','Order Subtotal','money',null,null,15),
  ('ticket','customer_shipping','Customer Shipping (charged)','money',null,null,16),
  ('ticket','order_total','Order Total','money',null,null,17),
  ('ticket','shipping_waiver','Shipping Waiver','money',null,null,18),
  ('ticket','limits_value','LIMITS Value (legacy)','money',null,null,19),
  ('ticket','affected_product_cost','Affected Product Cost','money',null,null,20),
  ('ticket','actual_shipping_cost','Actual FedEx Shipping Cost','money',null,null,21),
  ('ticket','original_tracking','Original Tracking #','tracking',null,null,22),
  ('ticket','shipping_methods','Shipping Method','list_array','shipping_method',null,23),
  ('ticket','order_url','Order URL','url',null,null,24),
  ('ticket','point_of_contact','Point of Contact','list','point_of_contact',null,25),
  ('ticket','claim_number','Claim #','text',null,null,26),
  ('ticket','last_action','Last Action','text',null,null,27),
  -- filings (form answers)
  ('filing','line_numbers','Line #','text',null,array['claim'],1),
  ('filing','material_type','MATERIAL','material',null,array['claim','limits'],2),
  ('filing','products','PRODUCTS','products',null,array['claim','limits'],3),
  ('filing','custom_product','Custom material description','text',null,array['claim','limits'],4),
  ('filing','affected_qty','QTY','posint',null,array['claim'],5),
  ('filing','product_cost','COST (product only)','money',null,array['claim'],6),
  ('filing','actual_shipping_cost','SHIPPING COST (actual)','money',null,array['claim'],7),
  ('filing','claim_issue','ISSUE','list','claim_issue',array['claim'],8),
  ('filing','claim_issue_other','Other issue description','text',null,array['claim'],9),
  ('filing','shipping_methods','SHIPPING METHOD','list_array','shipping_method',array['claim'],10),
  ('filing','tracking_number','TRACKING NUMBER','tracking',null,array['claim'],11),
  ('filing','claim_eligibility','Claim eligibility','list','claim_eligibility',array['claim'],12),
  ('filing','point_of_contact','POINT OF CONTACT','list','point_of_contact',array['limits'],20),
  ('filing','limits_resolution','RESOLUTION','list','limits_resolution',array['limits'],21),
  ('filing','reprint_refund_value','REPRINT / REFUND VALUE','money',null,array['limits'],22),
  ('filing','limits_shipping_cost','SHIPPING COST (LIMITS)','money',null,array['limits'],23),
  ('filing','discount_value','DISCOUNT VALUE','money',null,array['limits'],24),
  ('filing','total_order_value','TOTAL ORDER VALUE','money',null,array['limits'],25),
  ('filing','problem','PROBLEM','list','limits_problem',array['limits'],26),
  ('filing','fault','FAULT','list','limits_fault',array['limits'],27),
  ('filing','approval','APPROVAL','list','approval',array['limits'],28),
  ('filing','approval_initials','Approver initials','initials',null,array['limits'],29),
  ('filing','claim_number','Claim # (carrier)','text',null,array['claim'],30),
  -- order lines
  ('order_line','line_number','Line #','text',null,null,1),
  ('order_line','description','Description','text',null,null,2),
  ('order_line','size','Size','text',null,null,3),
  ('order_line','quantity','Quantity','posint',null,null,4),
  ('order_line','billable_sqft','Billable SQFT (site)','decimal',null,null,5),
  ('order_line','billable_sqin','Billable SQIN (site)','decimal',null,null,6),
  ('order_line','unit_price','Unit Price','money',null,null,7),
  ('order_line','line_total','Line Total','money',null,null,8),
  -- shipments
  ('shipment','tracking_number','Tracking #','tracking',null,null,1),
  ('shipment','carrier','Carrier','text',null,null,2),
  ('shipment','service','Service','text',null,null,3),
  ('shipment','is_call_tag','Call tag','bool',null,null,4),
  ('shipment','ship_date','Ship date','date',null,null,5),
  ('shipment','actual_cost','Actual carrier cost','money',null,null,6),
  ('shipment','customer_charge','Customer shipping charge','money',null,null,7),
  ('shipment','notes','Notes','text',null,null,8),
  -- resolutions
  ('resolution','resolution_type','Type','text',null,null,1),
  ('resolution','status','Status','list','resolution_status',null,2),
  ('resolution','amount','Amount','money',null,null,3),
  ('resolution','shipping_waived','Shipping waived','money',null,null,4),
  ('resolution','decided_by','Decided by','text',null,null,5),
  ('resolution','decided_on','Decided on','date',null,null,6),
  ('resolution','notes','Notes','text',null,null,7),
  -- affected lines
  ('affected_line','affected_qty','Affected qty','posint',null,null,1),
  ('affected_line','notes','Notes','text',null,null,2);

insert into public.app_settings(key, value) values
  ('claims_form_url', to_jsonb('https://forms.cloud.microsoft/pages/responsepage.aspx?id=r13Lmh9FWEKLJY0YOZSQaMXYzfQ5rQVNoYRQaTwPeEFUMDUySFZZVlFJUDZNRlRQQ05GNkoxSzdSRy4u&route=shorturl'::text)),
  ('limits_form_url', 'null'::jsonb),
  ('backup_holidays', '[]'::jsonb),
  ('backup_enabled', 'true'::jsonb);
