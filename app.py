import os

from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup, WebAppInfo
from telegram.ext import (
    Application,
    CommandHandler,
    CallbackQueryHandler,
    MessageHandler,
    ContextTypes,
    filters
)

TOKEN = os.environ["TELEGRAM_BOT_TOKEN"]

async def play(update: Update, context: ContextTypes.DEFAULT_TYPE):
    keyboard = [
        [InlineKeyboardButton(
            "🎮 OPEN SHEGER BINGO",
            web_app=WebAppInfo(
                url="https://shegerbingoet.github.io/sheger-bingo/?page=game"
            )
        )]
    ]

    await update.message.reply_text(
        "🎱 SHEGER BINGO\n\n"
        "Tapha jalqabuuf button kana cuqaasi:",
        reply_markup=InlineKeyboardMarkup(keyboard)
    )

async def start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    keyboard = [
        [InlineKeyboardButton("🚀 Start", callback_data="start")],
        [InlineKeyboardButton("📝 Register", callback_data="register")],
     [InlineKeyboardButton(
    "Play",
    web_app=WebAppInfo(
        url="https://shegerbingoet.github.io/sheger-bingo/?page=game"
    )
)],
        [InlineKeyboardButton("💳 Deposit", callback_data="deposit")],
        [InlineKeyboardButton("💰 Balance", callback_data="balance")],
        [InlineKeyboardButton("🏧 Withdraw", callback_data="withdraw")],
    ]

    await update.message.reply_text(
        "🎱 WELCOME TO SHEGER BINGO!",
        reply_markup=InlineKeyboardMarkup(keyboard)
    )

async def buttons(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()

    if query.data == "deposit":
        context.user_data["action"] = "deposit"
        await query.message.reply_text(
            "💰 መጠኑን ከ10 ጀምሮ ያስገቡ።"
        )

    elif query.data == "withdraw":
        context.user_data["action"] = "withdraw"
        await query.message.reply_text(
            "💰 ማውጣት የሚፈልጉትን መጠን ያስገቡ።"
        )

    elif query.data == "register":
        await query.message.reply_text("📝 Register page is coming!")

    elif query.data == "play":
        await query.message.reply_text("🎮 Open Sheger Bingo to play!")

    elif query.data == "balance":
        await query.message.reply_text("💰 Your virtual balance: 100")

    elif query.data == "start":
        await query.message.reply_text("Welcome to Sheger Bingo!")

async def messages(update: Update, context: ContextTypes.DEFAULT_TYPE):
    action = context.user_data.get("action")

    if action in ["deposit", "withdraw"]:
        try:
            amount = int(update.message.text)

            if amount < 10:
                await update.message.reply_text("Minimum amount is 10.")
                return

            context.user_data["amount"] = amount
            context.user_data["action"] = "payment_method"

            keyboard = [
                [InlineKeyboardButton("Telebirr", callback_data="telebirr")],
                [InlineKeyboardButton("CBE Birr", callback_data="cbe")],
                [InlineKeyboardButton("Cancel", callback_data="cancel")]
            ]

            await update.message.reply_text(
                "Maaloo filadhu:",
                reply_markup=InlineKeyboardMarkup(keyboard)
            )

        except ValueError:
            await update.message.reply_text("Lakkoofsa sirrii galchi!")

async def payment_method(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()

    if query.data == "cancel":
        context.user_data.clear()
        await query.message.reply_text("Cancelled.")
        return

    if query.data in ["telebirr", "cbe"]:
        method = query.data
        amount = context.user_data.get("amount", 0)
        action = context.user_data.get("action")

        await query.message.reply_text(
            f"Filannoo kee: {method}\n"
            f"Hamma: {amount}\n"
            f"Kun demo qofa; kaffaltii dhugaa hin fudhannu."
        )

        context.user_data.clear()

def main():
    app = Application.builder().token(TOKEN).build()

    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("play", play))
    app.add_handler(CallbackQueryHandler(
        payment_method, pattern="^(telebirr|cbe|cancel)$"
    ))
    app.add_handler(CallbackQueryHandler(buttons))
    app.add_handler(MessageHandler(
        filters.TEXT & ~filters.COMMAND, messages
    ))

    print("Sheger Bingo Bot is running...")
    app.run_polling()

if __name__ == "__main__":
    main()