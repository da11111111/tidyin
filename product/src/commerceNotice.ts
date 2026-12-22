/** 特定商取引法に基づく表記. Name, address and phone are given on request. */
export type NoticeItem = { title: string; body: string };

const notices: Record<'ja' | 'en', readonly NoticeItem[]> = {
  ja: [
    { title: '販売事業者', body: 'tidyin開発者' },
    { title: '氏名・住所・電話番号', body: '購入前にご請求があれば、電子メールで遅滞なく開示します。下の「お問い合わせ」から、返信先を入力してご請求ください。' },
    { title: '販売価格', body: '「広告を非表示」の購入画面に表示する金額（税込）です。' },
    { title: '価格以外の費用', body: '通信料はお客様の負担です。' },
    { title: '支払方法', body: 'AppleのApp内課金です。Apple IDに登録されたお支払方法が使われます。' },
    { title: '支払時期', body: '購入を確定した時に請求されます。実際の引き落とし日はお支払方法により異なります。' },
    { title: '提供時期', body: '購入手続きの完了後、すぐに利用できます。' },
    { title: '返品・返金', body: 'デジタル商品のため、購入後の返品・返金は当方では受け付けていません。返金はAppleの手続き（reportaproblem.apple.com）によります。' },
    { title: '動作環境', body: 'iOS 16.4以降のiPhone、iPadOS 16.4以降のiPad。' },
  ],
  en: [
    { title: 'Seller', body: 'tidyin developer' },
    { title: 'Name, address and phone', body: 'Sent by email without delay if you ask before buying. Use Contact below and enter a reply address.' },
    { title: 'Price', body: 'The amount, tax included, shown when you choose to remove ads.' },
    { title: 'Other costs', body: 'You pay your own data charges.' },
    { title: 'Payment method', body: 'Apple in-app purchase, using the payment method of your Apple ID.' },
    { title: 'Payment time', body: 'Charged when you confirm the purchase. The debit date depends on your payment method.' },
    { title: 'Delivery', body: 'Available as soon as the purchase completes.' },
    { title: 'Returns and refunds', body: 'As a digital product, we do not accept returns or refunds. Refunds follow Apple (reportaproblem.apple.com).' },
    { title: 'Requirements', body: 'iPhone with iOS 16.4 or later, or iPad with iPadOS 16.4 or later.' },
  ],
};

export function commerceNotice(language: string): readonly NoticeItem[] {
  return language === 'ja' ? notices.ja : notices.en;
}
