export async function approveGstCompanyFixture(pool, companyId) {
  await pool.query(
    `UPDATE companies
        SET gstin = COALESCE(gstin, '27ABCDE1234F1Z5'),
            gst_legal_name = COALESCE(gst_legal_name, name),
            gst_certificate = COALESCE(
              gst_certificate,
              '{"name":"test-certificate.pdf","type":"application/pdf","file":"gst.pdf"}'::jsonb
            ),
            gst_document_status = 'uploaded',
            gst_verification_status = 'manual_verified',
            gst_verification_method = 'manual',
            gst_registration_status = 'active',
            gst_verified_at = COALESCE(gst_verified_at, $2),
            gst_official_details = jsonb_build_object('gstin', COALESCE(gstin, '27ABCDE1234F1Z5'), 'legalName', COALESCE(gst_legal_name, name)),
            gst_match_results = '{"gstin":true,"legalName":true}'::jsonb,
            verified = 1,
            company_approval_status = 'approved'
      WHERE id = $1`,
    [companyId, Date.now()]
  );
}
