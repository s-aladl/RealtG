/** Redfin result-page HTML for tests. */
export function resultPage({ homeId = '123', nextPage = null as number | null, sqft = '1,400', beds = '2', zipcode = '01234' } = {}) {
  const pagination = nextPage ? `<a href="/zipcode/${zipcode}/page-${nextPage}">${nextPage}</a>` : '';
  return `<html><body><table><tbody>
    <tr class="tableRow">
      <td class="col_address"><a class="address" href="/MA/Test/1-Main-St-${zipcode}/home/${homeId}" title="1 Main St, Test, MA">1 Main St</a></td>
      <td class="col_location">Downtown</td><td class="col_price">$600,000</td>
      <td class="col_beds">${beds}</td><td class="col_baths">2.5</td>
      <td class="col_sqft">${sqft}</td><td class="col_ppsqft">$429</td>
      <td class="col_days">107 days</td><td class="col_unknown">Keep this value</td>
    </tr></tbody></table>${pagination}</body></html>`;
}
