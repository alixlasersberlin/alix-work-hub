/** Copy contact/address fields only; never identities, finance data or consent. */
export function germanCustomerDraft(customer: Record<string, any>) {
  if (customer.source_system !== 'zoho_eu_2') throw new Error('Kein Austria-Kunde.');
  const ba = customer.billing_address || {};
  return {
    company_name: customer.company_name || '', contact_name: customer.contact_name || '',
    email: customer.email || '', phone: customer.phone || '',
    ba_address: ba.address || '', ba_street2: ba.street2 || '', ba_zip: ba.zip || '',
    ba_city: ba.city || '', ba_country: ba.country || '',
  };
}