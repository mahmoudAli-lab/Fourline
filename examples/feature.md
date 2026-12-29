# Qualify orders for free standard shipping at exactly 5,000 cents

The product page promises free standard shipping for an order total of 5,000
cents or more. At checkout, an order worth exactly 5,000 still pays a fee.
Keep integer cents and the public shippingFee function.

- 4,999 cents must cost 450 cents.
- 5,000 and 5,001 cents must both cost zero.
- Add a test for the exact threshold.
- Keep the existing below and above threshold tests intact.

Relevant files are shipping.mjs and shipping.test.mjs. Other products and
shipping options are outside the scope of this change.
