import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft, ShoppingBag, Trash2 } from 'lucide-react';
import { ServiceVisual } from '../components/ServiceVisual';
import { useApp } from '../context/AppContext';
import { formatPrice } from '../lib/storeApi';

export const CartPage: React.FC = () => {
  const { cart, cartTotal, cartHasUnavailable, updateCartQty, removeFromCart, clearCart } = useApp();
  const navigate = useNavigate();

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12 space-y-8">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[#1E162B]">سلة الطلبات</h1>
          <p className="text-sm text-[#5A4E6E] mt-1">
            راجعي الباقات والخدمات المختارة قبل الانتقال إلى تحديد المدينة والموعد.
          </p>
        </div>
        {cart.length > 0 && (
          <button
            type="button"
            onClick={clearCart}
            className="text-xs font-medium text-red-700 hover:underline"
          >
            إفراغ السلة
          </button>
        )}
      </div>

      {cart.length === 0 ? (
        <div className="bg-white rounded-3xl border border-[#E9DFF5] p-12 text-center space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-[#F4EFF9] text-[#6D4C9E] flex items-center justify-center mx-auto">
            <ShoppingBag className="w-8 h-8 stroke-[1.6]" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl font-bold text-[#1E162B]">سلة الطلبات فارغة حالياً</h2>
            <p className="text-sm text-[#5A4E6E]">
              استعرضي باقات ارتاح أو الخدمات المنفردة لإضافتها إلى طلبك.
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-3">
            <Link
              to="/packages"
              className="px-5 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
            >
              تصفح الباقات
            </Link>
            <Link
              to="/services"
              className="px-5 py-2.5 rounded-xl border border-[#D4C2EB] text-[#1E162B] text-sm font-semibold hover:bg-[#F4EFF9]"
            >
              تصفح الخدمات
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-8 space-y-4">
            {cartHasUnavailable && (
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 flex items-start gap-3 text-sm text-amber-900">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <span>
                  أحد العناصر في السلة لم يعد مفعلاً أو لم يُحدد سعره من الإدارة. يرجى إزالته لإتمام الحجز.
                </span>
              </div>
            )}

            {cart.map((item) => (
              <div
                key={item.key}
                className="bg-white rounded-2xl border border-[#E9DFF5] p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center gap-4"
              >
                <div className="w-full sm:w-28 rounded-xl overflow-hidden shrink-0 border border-[#F4EFF9]">
                  <ServiceVisual
                    imageUrl={item.imageUrl}
                    alt={item.name}
                    className="aspect-[4/3] w-full"
                  />
                </div>

                <div className="flex-1 space-y-1">
                  <p className="text-xs font-medium text-[#6D4C9E]">
                    {item.itemType === 'package' ? 'باقة' : 'خدمة منفردة'}
                  </p>
                  <h3 className="text-base font-bold text-[#1E162B]">{item.name}</h3>
                  <p className="text-sm text-[#5A4E6E] tabular-nums">
                    سعر الوحدة: {formatPrice(item.unitPrice)}
                  </p>
                </div>

                <div className="flex items-center gap-4 w-full sm:w-auto justify-between sm:justify-end">
                  {item.allowQuantity ? (
                    <div className="flex items-center gap-2 bg-[#FCFBFD] border border-[#E9DFF5] rounded-xl px-2 py-1">
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.key, item.quantity - 1)}
                        className="w-7 h-7 rounded-lg bg-white border border-[#D4C2EB] font-bold text-sm"
                      >
                        -
                      </button>
                      <span className="w-6 text-center font-bold text-sm tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.key, item.quantity + 1)}
                        className="w-7 h-7 rounded-lg bg-white border border-[#D4C2EB] font-bold text-sm"
                      >
                        +
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs text-[#6E6282]">الكمية: 1</span>
                  )}

                  <div className="text-left">
                    <p className="text-sm font-bold text-[#1E162B] tabular-nums">
                      {formatPrice(item.unitPrice * item.quantity)}
                    </p>
                  </div>

                  <button
                    type="button"
                    aria-label={`حذف ${item.name}`}
                    onClick={() => removeFromCart(item.key)}
                    className="p-2 rounded-lg text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <aside className="lg:col-span-4 bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-5">
            <h2 className="text-lg font-bold text-[#1E162B]">ملخص الطلب</h2>
            <div className="space-y-2 text-sm border-b border-[#F4EFF9] pb-4">
              <div className="flex justify-between text-[#5A4E6E]">
                <span>عدد العناصر</span>
                <span className="tabular-nums font-medium">
                  {cart.reduce((a, b) => a + b.quantity, 0)}
                </span>
              </div>
              <div className="flex justify-between text-base font-bold text-[#1E162B] pt-2">
                <span>الإجمالي</span>
                <span className="tabular-nums">{formatPrice(cartTotal)}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={cartHasUnavailable || cartTotal <= 0}
              onClick={() => navigate('/checkout')}
              className="w-full py-3 rounded-xl bg-[#6D4C9E] text-white font-semibold text-sm hover:bg-[#5B3A8C] disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
            >
              <span>الانتقال إلى إتمام الحجز</span>
              <ArrowLeft className="w-4 h-4" />
            </button>
            <p className="text-xs text-[#6E6282] leading-relaxed">
              تخضع جميع الحجوزات لمراجعة الإدارة والتحقق من توفر الطاقم والموعد في مكة المكرمة أو جدة.
            </p>
          </aside>
        </div>
      )}
    </div>
  );
};
