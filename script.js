let selected = null;
let selectedCards = [];
let playerBingoCards = [];
let drawnNumbers = [];
let drawInterval = null;
let drawTimeout = null;
let selectionTimeLeft = 60;
let selectionInterval = null;
let cardsConfirmed = false;
let cardsReserved = false;
let reservationInProgress = false;
let winnerSubmitting = false;
let winnerPageShowing = false;
let telegramInitData = "";

if (window.Telegram && window.Telegram.WebApp) {
    const telegramApp = window.Telegram.WebApp;

    telegramApp.ready();
    telegramInitData = telegramApp.initData || "";
}
let currentRoundId = null;

const API_BASE_URL = "https://sheger-bingo-46xx.onrender.com";

async function loadCurrentRound() {
    try {
        const response = await fetch(
            API_BASE_URL + "/current-round"
        );

        if (!response.ok) {
            throw new Error("Could not load current round");
        }

        const data = await response.json();

        currentRoundId = data.round_id;

        return data;

    } catch (error) {
        console.error("Round error:", error);
        return null;
    }
}

let mainWallet = Number(localStorage.getItem("sbMainWallet"));
let playWallet = Number(localStorage.getItem("sbPlayWallet"));

if (!localStorage.getItem("sbMainWallet")) {
    mainWallet = 1000;
}

if (!localStorage.getItem("sbPlayWallet")) {
    playWallet = 100;
}

let stake = 10;

function saveWallets() {
    localStorage.setItem("sbMainWallet", mainWallet);
    localStorage.setItem("sbPlayWallet", playWallet);
}

document.getElementById("main").textContent = mainWallet;
document.getElementById("play").textContent = playWallet;
function addTransaction(type, details) {
    let history = JSON.parse(
        localStorage.getItem("sbTransactions") || "[]"
    );

    history.unshift({
        type: type,
        details: details,
        date: new Date().toLocaleString()
    });

    localStorage.setItem(
        "sbTransactions",
        JSON.stringify(history)
    );
}

function showTransactionHistory() {
    const box = document.getElementById("transactionHistory");

    let history = JSON.parse(
        localStorage.getItem("sbTransactions") || "[]"
    );

    box.innerHTML = "";

    if (history.length === 0) {
        box.textContent = "No transactions yet.";
        return;
    }

    history.forEach(item => {
        const p = document.createElement("p");

        p.textContent =
            item.date + " - " + item.type + ": " + item.details;

        box.appendChild(p);
    });
}
function transferToPlay() {
    const amount = Number(
        document.getElementById("transferAmount").value
    );

    if (!Number.isInteger(amount) || amount < 1) {
        alert("Qarshii sirrii galchi!");
        return;
    }

    if (amount > mainWallet) {
        alert("Main Wallet kee gahaa miti!");
        return;
    }

    mainWallet -= amount;
    playWallet += amount;
    saveWallets();

    document.getElementById("main").textContent = mainWallet;
    document.getElementById("play").textContent = playWallet;
    document.getElementById("accountPlay").textContent = playWallet;
    addTransaction(
        "TRANSFER",
        amount + " points moved to Play Wallet"
    );

    alert("Transfer successful!");
}


const pages = [
    "menu",
    "register",
    "account",
    "balance",
    "history",
    "instruction",
    "game",
    "bingoPlay",
    "winnerPage"
];


function showPage(pageId) {
    pages.forEach(id => {
        const page = document.getElementById(id);

        if (page) {
            page.style.display = id === pageId ? "block" : "none";
        }
    });
}

function showMenu() {
    clearInterval(drawInterval);
    clearInterval(selectionInterval);
    clearTimeout(drawTimeout);

    drawInterval = null;
    selectionInterval = null;
    drawTimeout = null;

    showPage("menu");
}



async function showGame() {
    clearInterval(selectionInterval);

    document.getElementById("result").textContent = "Loading game...";

    try {
        const round = await loadCurrentRound();

        if (!round) {
            throw new Error("Could not load game round.");
        }

        currentRoundId = round.round_id;

        selectedCards = [];
        playerBingoCards = [];
        drawnNumbers = [];
        cardsConfirmed = false;

        if (round.status === "selection") {
            showPage("game");

            cardsReserved = false;
            reservationInProgress = false;

            document.getElementById("bingoCards").innerHTML = "";
            document.getElementById("selectedCardPreview").innerHTML = "";
            document.getElementById("cardSelection").style.display = "block";
            document.getElementById("selectedCount").textContent = "Selected: 0 / 2";
            document.getElementById("selectionTimer").textContent =
                round.seconds_left;

            document.querySelectorAll("#cardChoices button").forEach(btn => {
                btn.classList.remove("selected");
            });

            const response = await fetch(
                API_BASE_URL + "/my-cards",
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        init_data: telegramInitData,
                        round_id: currentRoundId
                    })
                }
            );

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.detail || "Could not check reserved cards."
                );
            }

            if (!Array.isArray(data.card_numbers)) {
                throw new Error("Invalid card data.");
            }

            if (data.card_numbers.length > 0) {
                selectedCards = data.card_numbers;
                cardsReserved = true;
                cardsConfirmed = true;

                document.getElementById("selectedCount").textContent =
                    "Reserved: " + selectedCards.length + " / 2";

                const previewBox =
                    document.getElementById("selectedCardPreview");

                previewBox.innerHTML = "";

                selectedCards.forEach((cardNumber, index) => {
                    const card = document.createElement("div");
                    card.className = "bingo-card";

                    card.innerHTML =
                        "<h3>Cartela No: " + cardNumber + "</h3>" +
                        generateBingoCard(index);

                    previewBox.appendChild(card);
                });

                document.getElementById("result").textContent =
                    "Your Cartela is already reserved.";
            } else {
                document.getElementById("result").textContent =
                    "Choose your Cartela";
            }

            startCardSelectionTimer();
            return;
        }

        if (round.status === "drawing") {
            const response = await fetch(
                API_BASE_URL + "/my-cards",
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        init_data: telegramInitData,
                        round_id: currentRoundId
                    })
                }
            );

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.detail || "Could not restore cards."
                );
            }

            if (
                !data.round_id ||
                !Array.isArray(data.card_numbers)
            ) {
                throw new Error("Invalid card data.");
            }

            currentRoundId = data.round_id;
            selectedCards = data.card_numbers;

            if (selectedCards.length === 0) {
                showPage("game");
                document.getElementById("result").textContent =
                    "You have no reserved cards in this round.";
                return;
            }

            cardsConfirmed = true;
            cardsReserved = true;

            const cardBox = document.getElementById("bingoCards");
            cardBox.innerHTML = "";

            selectedCards.forEach((cardNumber, index) => {
                const card = document.createElement("div");
                card.className = "bingo-card";

                card.innerHTML =
                    "<h3>Cartela No: " + cardNumber + "</h3>" +
                    generateBingoCard(index);

                cardBox.appendChild(card);
            });

            document.getElementById("cardSelection").style.display = "none";

            showPage("bingoPlay");

            document.getElementById("result").textContent =
                "Your cards restored! Loading Bingo numbers...";

            startBingoDraw();
            return;
        }

        showPage("game");
        document.getElementById("result").textContent =
            "No active game round.";

    } catch (error) {
        console.error("Game restore error:", error);

        showPage("game");
        document.getElementById("result").textContent =
            error.message;
    }
}

function showRegister() {
    showPage("register");
}

function showAccountInfo() {
    showPage("account");
}

function registerAccount() {
    const name = document.getElementById("regName").value.trim();
    const phone = document.getElementById("regPhone").value.trim();

    if (!name || !phone) {
        alert("Maqaa fi lakkoofsa bilbilaa guuti!");
        return;
    }

    let code = localStorage.getItem("sbCode");

    if (!code) {
        code = "SB" + Math.floor(100000 + Math.random() * 900000);
    }

    localStorage.setItem("sbName", name);
    localStorage.setItem("sbPhone", phone);
    localStorage.setItem("sbCode", code);

    alert("Registration successful!");
    showMenu();
}
function copyCode() {
    const code = localStorage.getItem("sbCode");

    if (!code) {
        alert("Dura Register godhi!");
        return;
    }

    navigator.clipboard.writeText(code)
        .then(() => alert("Code copied!"))
        .catch(() => alert("Code copy gochuu hin dandeenye."));
}

function showAccountInfo() {
    document.getElementById("accountName").textContent =
        localStorage.getItem("sbName") || "-";

    document.getElementById("accountPhone").textContent =
        localStorage.getItem("sbPhone") || "-";

    document.getElementById("accountCode").textContent =
        localStorage.getItem("sbCode") || "-";

    showPage("account");
}

function showBalance() {
    document.getElementById("balanceMain").textContent = mainWallet;
    document.getElementById("balancePlay").textContent = playWallet;

    document.getElementById("balanceCoin").textContent =
        localStorage.getItem("sbCoin") || 0;

    showPage("balance");
}

function showHistory() {
    showTransactionHistory();
    showPage("history");
}

const cardChoices = document.getElementById("cardChoices");

for (let i = 1; i <= 600; i++) {
    const btn = document.createElement("button");

    btn.textContent = i;
    btn.className = "number";

    btn.onclick = function () {
        if (cardsConfirmed || selectionTimeLeft <= 0) {
            return;
        }

        if (selectedCards.includes(i)) {
            selectedCards = selectedCards.filter(n => n !== i);
            btn.classList.remove("selected");
        } else {
            if (selectedCards.length >= 2) {
                alert("You can select only 2 cards!");
                return;
            }

            selectedCards.push(i);
            btn.classList.add("selected");
        }

        document.getElementById("selectedCount").textContent =
            "Selected: " + selectedCards.length + " / 2";

        playerBingoCards = [];

        const previewBox =
            document.getElementById("selectedCardPreview");

        previewBox.innerHTML = "";

        selectedCards.forEach((cardNumber, index) => {
            const card = document.createElement("div");
            card.className = "bingo-card";

            card.innerHTML =
                "<h3>Cartela No: " + cardNumber + "</h3>" +
                generateBingoCard(index);

            previewBox.appendChild(card);
        });
    };

    cardChoices.appendChild(btn);
}

const stakeInput = document.getElementById("stakeInput");

stakeInput.addEventListener("change", function () {
    stake = Number(stakeInput.value);

    if (stake < 1 || !Number.isInteger(stake)) {
        stake = 10;
        stakeInput.value = 10;
        alert("Stake sirrii galchi!");
    }
});

function playGame() {
    if (selected === null) {
        alert("Dura lakkoofsa filadhu!");
        return;
    }

    const playPart = Math.min(playWallet, stake);
    const mainPart = stake - playPart;

    if (mainWallet < mainPart) {
        alert("Wallet kee keessatti qarshiin gahaan hin jiru!");
        return;
    }

    playWallet -= playPart;
    mainWallet -= mainPart;

    const winningNumber = Math.floor(Math.random() * 600) + 1;

    let transactionDetails = "";

    if (selected === winningNumber) {
        const prize = stake * 5;
        mainWallet += prize;

        transactionDetails =
            "Stake: " + stake +
            " points | WON! Prize: " + prize + " points";

        document.getElementById("result").textContent =
            "Congratulations! You won " + prize +
            "! Number: " + winningNumber;
    } else {
        transactionDetails =
            "Stake: " + stake +
            " points | LOST | Number drawn: " + winningNumber;

        document.getElementById("result").textContent =
            "Number drawn: " + winningNumber +
            ". Your number: " + selected;
    }

    addTransaction("GAME", transactionDetails);

    document.getElementById("main").textContent = mainWallet;
    document.getElementById("play").textContent = playWallet;

    saveWallets();

    document.getElementById("accountPlay").textContent = playWallet;
    document.getElementById("accountMain").textContent = mainWallet;
}



async function startCardSelectionTimer() {
    clearInterval(selectionInterval);

    const round = await loadCurrentRound();

    if (!round || round.status !== "selection") {
        document.getElementById("result").textContent =
            "Card selection is not available.";
        return;
    }

    currentRoundId = round.round_id;
    selectionTimeLeft = round.seconds_left;

    document.getElementById("selectionTimer").textContent =
        selectionTimeLeft;

    selectionInterval = setInterval(function () {

        if (cardsReserved) {
            if (selectionTimeLeft > 0) {
                selectionTimeLeft--;
                document.getElementById("selectionTimer").textContent =
                    selectionTimeLeft;
            }
        } else {
            selectionTimeLeft = Math.max(
                0,
                selectionTimeLeft - 1
            );

            document.getElementById("selectionTimer").textContent =
                selectionTimeLeft;

            if (
                selectionTimeLeft <= 8 &&
                selectedCards.length > 0 &&
                !reservationInProgress
            ) {
                confirmCards();
            }
        }

        if (selectionTimeLeft <= 0) {
            if (reservationInProgress) {
                document.getElementById("result").textContent =
                    "Finishing card reservation...";
                return;
            }

            clearInterval(selectionInterval);

            if (cardsReserved) {
                openBingoPlayAfterSelection();
            } else {
                document.getElementById("result").textContent =
                    "Cards could not be reserved. Please try again.";
            }
        }

    }, 1000);
}






async function confirmCards() {
    if (cardsReserved || reservationInProgress) {
        return;
    }

    if (selectedCards.length === 0) {
        return;
    }

    if (!telegramInitData) {
        document.getElementById("result").textContent =
            "Please open Sheger Bingo inside Telegram!";
        return;
    }

    reservationInProgress = true;

    // Round ID yeroo filannoo qabame sana
    const reservationRoundId = currentRoundId;

    // Cartela filatame yeroo request erguu jijjiiramuu irraa eegu
    const cardsToReserve = [...selectedCards];

    document.getElementById("result").textContent =
        "Reserving your cards...";

    try {
        const response = await fetch(
            API_BASE_URL + "/reserve-cards",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: telegramInitData,
                    round_id: reservationRoundId,
                    card_numbers: cardsToReserve
                })
            }
        );

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.detail || "Card reservation failed"
            );
        }

        cardsReserved = true;
        cardsConfirmed = true;

        document.getElementById("result").textContent =
            "Cards reserved successfully!";

    } catch (error) {
        document.getElementById("result").textContent =
            error.message;

        console.error("Card reservation error:", error);

    } finally {
        reservationInProgress = false;
    }
}

function openBingoPlayAfterSelection() {

    playerBingoCards = [];

    const cardBox =
        document.getElementById("bingoCards");

    cardBox.innerHTML = "";

    selectedCards.forEach((cardNumber, index) => {

        const card = document.createElement("div");

        card.className = "bingo-card";

        card.innerHTML =
            "<h3>Cartela No: " + cardNumber + "</h3>" +
            generateBingoCard(index);

        cardBox.appendChild(card);
    });

    document.getElementById("cardSelection").style.display =
        "none";

    showPage("bingoPlay");

    document.getElementById("result").textContent =
        "Waiting for shared Bingo numbers...";

    startBingoDraw();
}



function buildNumberBoard() {
    const board = document.getElementById("numberBoard");
    board.innerHTML = "";

    const letters = ["B", "I", "N", "G", "O"];

    letters.forEach((letter, col) => {
        const column = document.createElement("div");
        column.className = "bingo-number-column";

        const heading = document.createElement("h3");
        heading.textContent = letter;
        column.appendChild(heading);

        for (let n = col * 15 + 1; n <= (col + 1) * 15; n++) {
            const cell = document.createElement("div");
            cell.id = "number-" + n;
            cell.textContent = n;
            cell.className = "bingo-number";
            column.appendChild(cell);
        }

        board.appendChild(column);
    });
}

buildNumberBoard();
function drawBingoNumber() {
    if (drawnNumbers.length >= 75) {
        clearInterval(drawInterval);
        return;
    }

    const remaining = [];

    for (let n = 1; n <= 75; n++) {
        if (!drawnNumbers.includes(n)) {
            remaining.push(n);
        }
    }

    const index = Math.floor(Math.random() * remaining.length);
    const number = remaining[index];

    drawnNumbers.push(number);

    const letter = ["B", "I", "N", "G", "O"][
        Math.floor((number - 1) / 15)
    ];

    document.getElementById("currentNumber").textContent =
        letter + "-" + number;

    const boardCell = document.getElementById("number-" + number);
    if (boardCell) {
        boardCell.classList.add("called");
    }

    document.getElementById("calledCount").textContent =
        drawnNumbers.length;

    document.getElementById("recentNumbers").textContent =
        drawnNumbers.slice(-5).reverse().join(" | ");

    document.querySelectorAll(".bingo-cell").forEach(cell => {
        if (Number(cell.dataset.number) === number) {
            cell.classList.add("called");
        }
    });

    if (checkBingoWinner()) {
        return;
    }
}

async function checkBingoWinner() {
    if (winnerSubmitting) return false;

    for (
        let cardIndex = 0;
        cardIndex < playerBingoCards.length;
        cardIndex++
    ) {
        const columns = playerBingoCards[cardIndex];

        const marked = (row, col) => {
            if (row === 2 && col === 2) return true;
            return drawnNumbers.includes(columns[col][row]);
        };

        let lineWin = false;

        // 5 Horizontal lines
        for (let row = 0; row < 5; row++) {
            if ([0, 1, 2, 3, 4].every(
                col => marked(row, col)
            )) {
                lineWin = true;
            }
        }

        // 5 Vertical lines
        for (let col = 0; col < 5; col++) {
            if ([0, 1, 2, 3, 4].every(
                row => marked(row, col)
            )) {
                lineWin = true;
            }
        }

        // 2 Diagonal lines
        if ([0, 1, 2, 3, 4].every(
            i => marked(i, i)
        )) {
            lineWin = true;
        }

        if ([0, 1, 2, 3, 4].every(
            i => marked(i, 4 - i)
        )) {
            lineWin = true;
        }

        // Four Corners
        const cornersWin =
            marked(0, 0) &&
            marked(0, 4) &&
            marked(4, 0) &&
            marked(4, 4);

        if (!lineWin && !cornersWin) continue;

        winnerSubmitting = true;
        clearInterval(drawInterval);

        const winType = lineWin ? "line" : "four_corners";
        const cardNumber = selectedCards[cardIndex];

        try {
            document.getElementById("result").textContent =
                "Checking your Bingo result...";

            const response = await fetch(
                API_BASE_URL + "/submit-winner",
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        init_data: telegramInitData,
                        round_id: currentRoundId,
                        card_number: cardNumber,
                        win_type: winType
                    })
                }
            );

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.detail || "Winner verification failed"
                );
            }

            const winnersResponse = await fetch(
                API_BASE_URL + "/round/" +
                currentRoundId + "/winners"
            );

            if (!winnersResponse.ok) {
                throw new Error("Could not load winners");
            }

            const winnersData = await winnersResponse.json();

            const winnerList =
                document.getElementById("winnerList");

            const winningCard =
                document.getElementById("winningCard");

            winnerList.innerHTML = "";
            winningCard.innerHTML = "";

            winnersData.winners.forEach(winner => {
                const item = document.createElement("p");

                item.textContent =
                    (winner.first_name || "Player") +
                    " - Cartela No: " +
                    winner.card_number +
                    " - " +
                    winner.win_type;

                winnerList.appendChild(item);
            });

            const cardInfo = document.createElement("h2");
            cardInfo.textContent =
                "🏆 Winning Cartela No: " + cardNumber;

            winningCard.appendChild(cardInfo);

            await showWinnerPage();

            return true;

        } catch (error) {
            winnerSubmitting = false;

            document.getElementById("result").textContent =
                "Bingo Error: " + error.message;

            console.error("Winner submission error:", error);

            return false;
        }
    }

    return false;
}
async function showWinnerPage() {
    if (winnerPageShowing) return;

    winnerPageShowing = true;

    try {
        const response = await fetch(
            API_BASE_URL + "/round/" +
            currentRoundId + "/winners"
        );

        if (!response.ok) {
            throw new Error("Could not load winners");
        }

        const data = await response.json();

        const winnerList =
            document.getElementById("winnerList");

        const winningCard =
            document.getElementById("winningCard");

        winnerList.innerHTML = "";
        winningCard.innerHTML = "";

        data.winners.forEach(winner => {
            const item = document.createElement("p");

            item.textContent =
                (winner.first_name || "Player") +
                " - Cartela No: " +
                winner.card_number +
                " - " +
                winner.win_type;

            winnerList.appendChild(item);
        });
        const cardInfo = document.createElement("h2");

            cardInfo.textContent =
              "🏆 Winning Cartela(s): " +
              data.winners.map(winner => winner.card_number).join(", ");

        winningCard.appendChild(cardInfo);

        showPage("winnerPage");

        let seconds = 4;

        document.getElementById(
            "nextGameCountdown"
        ).textContent = seconds;

        const countdown = setInterval(() => {
            seconds--;

            document.getElementById(
                "nextGameCountdown"
            ).textContent = seconds;

            if (seconds <= 0) {
                clearInterval(countdown);
                winnerSubmitting = false;
                winnerPageShowing = false;
                showGame();
            }

        }, 1000);

    } catch (error) {
        winnerPageShowing = false;
        winnerSubmitting = false;

        console.error("Winner page error:", error);

        document.getElementById("result").textContent =
            "Could not load winner information. Please try again.";
    }
}



function startBingoDraw() {
    clearInterval(drawInterval);

    drawnNumbers = [];

    document.getElementById("currentNumber").textContent = "---";
    document.getElementById("calledCount").textContent = "0";
    document.getElementById("recentNumbers").textContent = "";

    document.querySelectorAll(".bingo-number").forEach(cell => {
        cell.classList.remove("called");
    });

    document.querySelectorAll(".bingo-cell").forEach(cell => {
        cell.classList.remove("called");
    });

    document.getElementById("result").textContent =
        "Waiting for shared Bingo numbers...";

    if (!currentRoundId) {
        document.getElementById("result").textContent =
            "Round not found!";
        return;
    }


    drawInterval = setInterval(async function () {
        try {

            // Backend irratti round haaromsuu
            const roundResponse = await fetch(
                API_BASE_URL + "/current-round",
                { cache: "no-store" }
            );

            if (!roundResponse.ok) {
                throw new Error("Could not load current round");
            }

            const roundData = await roundResponse.json();

            console.log(
                "ROUND CHECK:",
                "currentRoundId =", currentRoundId,
                "backendRoundId =", roundData.round_id,
                "status =", roundData.status
            );

            if (roundData.round_id !== currentRoundId) {
                console.log(
                    "Waiting for reserved round:",
                    currentRoundId
                );
                return;
            }

            if (roundData.status === "completed") {
                clearInterval(drawInterval);
                await showWinnerPage();
                return;
            }

            if (roundData.status !== "drawing") {
                document.getElementById("result").textContent =
                    "Waiting for drawing to start...";
                return;
            }

            // Backend irraa lakkoofsa haaraa akka ba'u gaafachuu
            const drawResponse = await fetch(
                API_BASE_URL + "/draw-number/" + currentRoundId,
                { method: "POST" }
            );

            const drawData = await drawResponse.json();

            console.log("BINGO DRAW RESPONSE:", drawData);

            if (!drawResponse.ok) {
                throw new Error(
                    drawData.detail || "Bingo drawing failed"
                );
            }

            if (drawData.status === "not_drawing") {
                console.log("Round is not in drawing status");
            }

            // Lakkoofsota ba'an database irraa dubbisuu
            const response = await fetch(
                API_BASE_URL + "/round/" +
                currentRoundId + "/drawn-numbers"
            );


            if (!response.ok) {
                throw new Error("Could not load drawn numbers");
            }

            const data = await response.json();

            for (const item of data.drawn_numbers) {
                const number = item.number;

                if (drawnNumbers.includes(number)) {
                    continue;
                }

                drawnNumbers.push(number);

                const letter = ["B", "I", "N", "G", "O"][
                    Math.floor((number - 1) / 15)
                ];

                document.getElementById("currentNumber").textContent =
                    letter + "-" + number;

                const boardCell =
                    document.getElementById("number-" + number);

                if (boardCell) {
                    boardCell.classList.add("called");
                }

                document.getElementById("calledCount").textContent =
                    drawnNumbers.length;

                document.getElementById("recentNumbers").textContent =
                    drawnNumbers.slice(-5).reverse().join(" | ");

                document.querySelectorAll(".bingo-cell").forEach(cell => {
                    if (Number(cell.dataset.number) === number) {
                        cell.classList.add("called");
                    }
                });
                if (await checkBingoWinner()) {
                    clearInterval(drawInterval);
                    return;
                }
            }

            if (drawnNumbers.length >= 75) {
                clearInterval(drawInterval);
            }

        } catch (error) {
            document.getElementById("result").textContent =
                "Bingo Error: " + error.message;

            console.error("Bingo draw error:", error);
        }
    }, 1000);
}

function showInstruction() {
    showPage("instruction");
}

function generateBingoCard(cardIndex) {
    const cardNumber = selectedCards[cardIndex];

    const ranges = [
        [1, 15],
        [16, 30],
        [31, 45],
        [46, 60],
        [61, 75]
    ];

    let seed = cardNumber;

    function seededRandom() {
        seed = (seed * 9301 + 49297) % 233280;
        return seed / 233280;
    }

    const columns = ranges.map(range => {
        const numbers = [];

        while (numbers.length < 5) {
            const n = Math.floor(
                seededRandom() * (range[1] - range[0] + 1)
            ) + range[0];

            if (!numbers.includes(n)) {
                numbers.push(n);
            }
        }

        return numbers;
    });

    playerBingoCards.push(columns);

    let html = `<div class="bingo-grid" data-card="${cardIndex}">`;

    ["B", "I", "N", "G", "O"].forEach(letter => {
        html += `<div>${letter}</div>`;
    });

    for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 5; col++) {
            if (row === 2 && col === 2) {
                html += `<div class="free-cell">FREE</div>`;
            } else {
                html += `<div class="bingo-cell" data-number="${columns[col][row]}">${columns[col][row]}</div>`;
            }
        }
    }

    html += `</div>`;
    return html;
}



