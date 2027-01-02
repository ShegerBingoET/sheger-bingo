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

    checkAdminButton();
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
    "winnerPage",
    "adminDashboard",
    "adminProviders",
    "adminProviderRoleHistory",
    "providerDashboard",
    "providerInvite"
];


function showPage(pageId) {
    pages.forEach(id => {
        const page = document.getElementById(id);

        if (page) {
            page.style.display = id === pageId ? "block" : "none";
        }
    });
}

async function openAdminDashboard() {

    const initData = window.Telegram?.WebApp?.initData;

    if (!initData) {
        alert("Please open Sheger Bingo through Telegram.");
        return;
    }

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/admin-check",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData
                })
            }
        );

        const result = await response.json();

        if (!response.ok || !result.authorized) {
            alert("Admin access denied.");
            return;
        }

        showPage("adminDashboard");
        showAdminMenu();

    } catch (error) {
        console.error("Admin check error:", error);
        alert("Could not connect to admin server.");
    }
}

async function checkAdminButton() {

    const initData = window.Telegram?.WebApp?.initData;
    const adminButton = document.getElementById("adminMenuButton");

    if (!initData || !adminButton) {
        return;
    }

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/admin-check",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData
                })
            }
        );

        const result = await response.json();

        adminButton.style.display =
            response.ok && result.authorized ? "block" : "none";

    } catch (error) {
        console.error("Admin button check error:", error);
        adminButton.style.display = "none";
    }
}


function showMenu() {
    clearInterval(drawInterval);
    clearInterval(selectionInterval);
    clearTimeout(drawTimeout);

    drawInterval = null;
    selectionInterval = null;
    drawTimeout = null;

    showPage("menu");

    checkProviderAccess();
    checkProviderInvitationAccess();
}




window.showGame = async function() {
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
               cardsConfirmed = false;
               cardsReserved = false;

               document.getElementById("bingoCards").innerHTML = "";
               document.getElementById("cardSelection").style.display = "none";
               document.getElementById("spectatorNotice").style.display = "block";

               showPage("bingoPlay");

               document.getElementById("result").textContent =
                   "👀 Watching Only — You are watching this Bingo round.";

               startBingoDraw();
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
            document.getElementById("spectatorNotice").style.display = "none";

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
};

function showRegister() {
    showPage("register");
}

function showAccountInfo() {
    showPage("account");
}

async function registerAccount() {
    const name = document.getElementById("regName").value.trim();

    if (!name) {
        alert("Please enter your name!");
        return;
    }

    const initData = window.Telegram?.WebApp?.initData;

    if (!initData) {
        alert("Please open Sheger Bingo through Telegram.");
        return;
    }

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/register-player",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData
                })
            }
        );

        if (!response.ok) {
            throw new Error("Registration failed");
        }

        alert("Registration successful!");
        showMenu();

    } catch (error) {
        console.error("Registration error:", error);
        alert("Registration failed. Please try again.");
    }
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

    const endTime = new Date(
        round.selection_ends_at
    ).getTime();

    const deadline = Number.isFinite(endTime)
        ? endTime
        : Date.now() + round.seconds_left * 1000;

    function updateTimer() {
        selectionTimeLeft = Math.max(
            0,
            Math.ceil((deadline - Date.now()) / 1000)
        );

        document.getElementById("selectionTimer").textContent =
            selectionTimeLeft;

        if (
            selectionTimeLeft <= 8 &&
            selectedCards.length > 0 &&
            !cardsReserved &&
            !reservationInProgress
        ) {
            confirmCards();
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
    }

    updateTimer();

    selectionInterval = setInterval(updateTimer, 250);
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

    if (selectionTimeLeft <= 0 && cardsReserved) {
        clearInterval(selectionInterval);
        openBingoPlayAfterSelection();
    }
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

    try {
        const response = await fetch(
            API_BASE_URL + "/current-round",
            { cache: "no-store" }
        );

        if (!response.ok) {
            throw new Error("Could not check round status");
        }

        const roundData = await response.json();

        if (
            roundData.round_id === currentRoundId &&
            roundData.status === "completed"
        ) {
            winnerSubmitting = true;
            clearInterval(drawInterval);

            await showWinnerPage();
            return true;
        }

        return false;

    } catch (error) {
        console.error("Winner check error:", error);
        return false;
    }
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

        if (!data.winners || data.winners.length === 0) {
            throw new Error("No winners found");
        }

        const title = document.createElement("h2");

        title.textContent =
            data.winners.length === 1
                ? "🏆 1 Player Won!"
                : "🏆 " + data.winners.length + " Players Won!";

        winnerList.appendChild(title);

        data.winners.forEach(winner => {
            const item = document.createElement("p");

            item.textContent =
                (winner.first_name || "Player") +
                " - Cartela No: " +
                winner.card_number;

            winnerList.appendChild(item);
        });

        const drawnResponse = await fetch(
            API_BASE_URL + "/round/" +
            currentRoundId + "/drawn-numbers"
        );

        if (!drawnResponse.ok) {
            throw new Error("Could not load drawn numbers");
        }

        const drawnData = await drawnResponse.json();

        const drawn = drawnData.drawn_numbers.map(
            item => item.number
        );

        const cardNumber = data.winners[0].card_number;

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
                    seededRandom() *
                    (range[1] - range[0] + 1)
                ) + range[0];

                if (!numbers.includes(n)) {
                    numbers.push(n);
                }
            }

            return numbers;
        });

        const cardTitle = document.createElement("h2");

        cardTitle.textContent =
            "🏆 Winning Cartela No: " + cardNumber;

        winningCard.appendChild(cardTitle);

        const grid = document.createElement("div");
        grid.className = "bingo-grid";

        ["B", "I", "N", "G", "O"].forEach(letter => {
            const cell = document.createElement("div");
            cell.textContent = letter;
            grid.appendChild(cell);
        });

        for (let row = 0; row < 5; row++) {
            for (let col = 0; col < 5; col++) {
                const cell = document.createElement("div");

                if (row === 2 && col === 2) {
                    cell.className = "free-cell";
                    cell.textContent = "FREE";
                } else {
                    const number = columns[col][row];

                    cell.className = "bingo-cell";
                    cell.textContent = number;

                    if (drawn.includes(number)) {
                        cell.classList.add("called");
                    }
                }

                grid.appendChild(cell);
            }
        }

        winningCard.appendChild(grid);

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

async function showAdminHome() {
    showPage("adminDashboard");

    const adminHome = document.getElementById("adminHome");
    const adminPlayers = document.getElementById("adminPlayers");
    const adminMenu = document.querySelector(".admin-menu");

    if (adminHome) {
        adminHome.style.display = "block";
    }

    if (adminPlayers) {
        adminPlayers.style.display = "none";
    }

    if (adminMenu) {
        adminMenu.style.setProperty("display", "none", "important");
    }

    const initData = window.Telegram?.WebApp?.initData;

    if (!initData) {
        console.error("Telegram initData is missing.");
        return;
    }

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/admin-dashboard-stats",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData
                })
            }
        );

        if (!response.ok) {
            throw new Error("Dashboard data could not be loaded.");
        }

        const data = await response.json();

        document.getElementById("adminSystemStatus").textContent =
            "🟢 Dashboard Connected";

        document.getElementById("adminCurrentRound").textContent =
            data.current_round ?? "-";

        document.getElementById("adminRoundPlayers").textContent =
            data.players_in_round;

        document.getElementById("adminReservedCards").textContent =
            data.reserved_cartelas;

        document.getElementById("adminCompletedGames").textContent =
            data.completed_games;

        document.getElementById("adminTotalWinners").textContent =
            data.total_winners;

        const activityBox = document.getElementById("adminRecentActivity");

        if (activityBox) {
            if (data.recent_activity && data.recent_activity.length > 0) {
                activityBox.textContent = data.recent_activity.map(item => {
                    const date = item.won_at
                        ? new Date(item.won_at).toLocaleString()
                        : "Date unavailable";

                    return `🏆 ${item.first_name} - Round ${item.round_id} - Cartela ${item.card_number} - ${item.win_type} - ${date}`;
                }).join("\n");
            } else {
                activityBox.textContent = "No recent activity.";
            }
        }

    } catch (error) {
        console.error("Admin dashboard error:", error);
        document.getElementById("adminSystemStatus").textContent =
            "Unable to load dashboard data.";
    }
}

let adminPlayersCurrentPage = 1;
const ADMIN_PLAYERS_PAGE_SIZE = 100;

async function showAdminPlayers(page = 1) {
    adminPlayersCurrentPage = Math.max(1, page);

    showPage("adminDashboard");

    const adminHome = document.getElementById("adminHome");
    const adminPlayers = document.getElementById("adminPlayers");
    const adminMenu = document.querySelector(".admin-menu");

    if (adminHome) {
        adminHome.style.display = "none";
    }

    if (adminMenu) {
        adminMenu.style.setProperty("display", "none", "important");
    }

    if (adminPlayers) {
        adminPlayers.style.display = "block";
    }

    const initData = window.Telegram?.WebApp?.initData;

    if (!initData) {
        alert("Please open Sheger Bingo through Telegram.");
        return;
    }

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/admin-players",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData,
                    page: adminPlayersCurrentPage,
                    page_size: ADMIN_PLAYERS_PAGE_SIZE
                })
            }
        );

        if (!response.ok) {
            throw new Error("Could not load players.");
        }

        const data = await response.json();
        const totalPages = Math.max(data.total_pages || 1, 1);

        const prevButton = document.getElementById("adminPlayersPrev");
        const nextButton = document.getElementById("adminPlayersNext");
        const pageInfo = document.getElementById("adminPlayersPageInfo");

        if (pageInfo) {
            pageInfo.textContent = `Page ${data.page} of ${totalPages}`;
        }

        if (prevButton) {
            prevButton.disabled = data.page <= 1;
        }

        if (nextButton) {
            nextButton.disabled = data.page >= totalPages;
        }

        const playersList = document.getElementById("adminPlayersList");
        const playersCount = document.getElementById("adminPlayersCount");

        if (playersCount) {
            playersCount.textContent = `Total Players: ${data.total_players}`;
        }

        if (playersList) {
            playersList.replaceChildren();

            if (!data.players || data.players.length === 0) {
                playersList.textContent = "No players registered yet.";
            } else {
                data.players.forEach(player => {
                    const card = document.createElement("div");
                    card.className = "admin-stat-card";

                    const name = document.createElement("h3");
                    name.textContent = player.first_name;

                    const username = document.createElement("p");
                    username.textContent = player.username
                        ? `@${player.username}`
                        : "No username";

                    const status = document.createElement("p");
                    status.textContent = `Status: ${player.status}`;

                    card.append(name, username, status);
                    playersList.appendChild(card);
                });
            }
        }

    } catch (error) {
        console.error("Admin players error:", error);
        alert("Could not load player records.");
    }
}

async function showAdminProviders() {
    showPage("adminDashboard");

    const adminHome = document.getElementById("adminHome");
    const adminPlayers = document.getElementById("adminPlayers");
    const adminProviders = document.getElementById("adminProviders");
    const historyPage = document.getElementById("adminProviderRoleHistory");
    const adminMenu = document.querySelector(".admin-menu");

    if (adminHome) {
        adminHome.style.display = "none";
    }
    if (historyPage) {
        historyPage.style.display = "none";
    }

    if (adminPlayers) {
        adminPlayers.style.display = "none";
    }

    if (adminProviders) {
        adminProviders.style.display = "block";
    }

    if (adminMenu) {
        adminMenu.style.setProperty("display", "none", "important");
    }

    const initData = window.Telegram?.WebApp?.initData;

    if (!initData) {
        alert("Please open Sheger Bingo through Telegram.");
        return;
    }

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/admin-providers",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData
                })
            }
        );

        if (!response.ok) {
            throw new Error("Could not load providers.");
        }

        const data = await response.json();

        const providersList = document.getElementById("adminProvidersList");
        const providersCount = document.getElementById("adminProvidersCount");

        providersCount.textContent =
            `Total Providers: ${data.total_providers}`;

        providersList.replaceChildren();

        if (!data.providers || data.providers.length === 0) {
            providersList.textContent = "No providers registered yet.";
            return;
        }

               data.providers.forEach(provider => {
            const card = document.createElement("div");
            card.className = "admin-stat-card";

            const name = document.createElement("h3");
            name.textContent = provider.first_name;

            const username = document.createElement("p");
            username.textContent = provider.username
                ? `@${provider.username}`
                : "No username";

            const role = document.createElement("p");
            role.textContent = `Role: ${provider.role}`;

            const status = document.createElement("p");
            status.textContent = `Status: ${provider.status}`;

            card.append(name, username, role, status);
            const roleOptions = {
                 viewer: ["support"],
                 support: ["viewer", "manager"],
                 manager: ["support"]
        };

            const allowedRoles =
                provider.status === "active"
                    ? (roleOptions[provider.role] || [])
                    : [];


            if (allowedRoles.length > 0) {
                const roleSelect = document.createElement("select");
                roleSelect.className = "provider-role-select";

                allowedRoles.forEach(newRole => {
                    const option = document.createElement("option");
                    option.value = newRole;
                    option.textContent = newRole.toUpperCase();
                    roleSelect.appendChild(option);
                });

                const changeRoleButton = document.createElement("button");
                changeRoleButton.textContent = "CHANGE ROLE";

                changeRoleButton.onclick = () =>
                    adminProviderRoleChange(provider.id, roleSelect.value);

                card.append(roleSelect, changeRoleButton);
            }

            if (provider.status === "pending") {
                const approveButton = document.createElement("button");
                approveButton.textContent = "✓ APPROVE";
                approveButton.onclick = () =>
                    adminProviderAction(provider.id, "approve");

                card.appendChild(approveButton);
            }

            if (provider.status === "active") {
                const suspendButton = document.createElement("button");
                suspendButton.textContent = "SUSPEND";
                suspendButton.onclick = () =>
                    adminProviderAction(provider.id, "suspend");

                card.appendChild(suspendButton);
            }
            if (provider.status === "suspended") {
                const reactivateButton = document.createElement("button");
                reactivateButton.textContent = "↻ REACTIVATE";
                reactivateButton.onclick = () =>
                    adminProviderAction(provider.id, "reactivate");

                card.appendChild(reactivateButton);
            }
            if (
                provider.status === "active" ||
                provider.status === "suspended" ||
                provider.status === "inactive"
            ) {
               const removeButton = document.createElement("button");
               removeButton.textContent = "✕ REMOVE";
               removeButton.onclick = () =>
                    adminProviderAction(provider.id, "remove");

               card.appendChild(removeButton);
            }

            if (provider.status === "removed") {
                const removedNotice = document.createElement("p");
                removedNotice.textContent = "PROVIDER REMOVED — ACCESS DISABLED";
                card.appendChild(removedNotice);
            }

            providersList.appendChild(card);
        });

    } catch (error) {
        console.error("Admin providers error:", error);
        alert("Could not load provider records.");
    }
}

async function showAdminProviderRoleHistory() {
    showPage("adminDashboard");

    const adminHome = document.getElementById("adminHome");
    const adminPlayers = document.getElementById("adminPlayers");
    const adminProviders = document.getElementById("adminProviders");
    const historyPage = document.getElementById("adminProviderRoleHistory");
    const adminMenu = document.querySelector(".admin-menu");

    if (adminHome) adminHome.style.display = "none";
    if (adminPlayers) adminPlayers.style.display = "none";
    if (adminProviders) adminProviders.style.display = "none";
    if (adminMenu) {
        adminMenu.style.setProperty("display", "none", "important");
    }

    historyPage.style.display = "block";

    const historyList = document.getElementById(
        "adminProviderRoleHistoryList"
    );

    const historyCount = document.getElementById(
        "adminProviderRoleHistoryCount"
    );

    const initData = window.Telegram?.WebApp?.initData;

    if (!initData) {
        alert("Please open Sheger Bingo through Telegram.");
        return;
    }

    historyList.textContent = "Loading role change history...";

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/admin-provider-role-history",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData
                })
            }
        );

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.detail || "Could not load role change history."
            );
        }

        historyList.replaceChildren();

        const history = data.history || [];

        historyCount.textContent =
            `Total Role Changes: ${history.length}`;

        if (history.length === 0) {
            historyList.textContent = "No role changes recorded yet.";
            return;
        }

        history.forEach(item => {
            const card = document.createElement("div");
            card.className = "admin-stat-card";

            const name = document.createElement("h3");
            name.textContent = item.first_name || "Unknown Provider";

            const oldRole = document.createElement("p");
            oldRole.textContent = `Old Role: ${item.old_role}`;

            const newRole = document.createElement("p");
            newRole.textContent = `New Role: ${item.new_role}`;

            const changedBy = document.createElement("p");
            changedBy.textContent = `Changed By: ${item.changed_by}`;

            const date = document.createElement("p");
            date.textContent = `Date: ${
                item.created_at
                    ? new Date(item.created_at).toLocaleString()
                    : "Unknown"
            }`;

            card.append(
                name,
                oldRole,
                newRole,
                changedBy,
                date
            );

            historyList.appendChild(card);
        });

    } catch (error) {
        console.error("Provider role history error:", error);
        historyList.textContent = "Could not load role change history.";
        alert(error.message || "Could not load role change history.");
    }
}




async function createProviderInvite() {
    const role = document.getElementById("providerRole").value;
    const telegramIdInput =
        document.getElementById("providerTelegramId");
    const resultBox =
        document.getElementById("providerInviteResult");
    const codeBox =
        document.getElementById("providerInviteCode");
    const initData = window.Telegram?.WebApp?.initData;

    const invitedTelegramId = telegramIdInput.value.trim();

    if (!initData) {
        alert("Please open Sheger Bingo through Telegram.");
        return;
    }

    if (!/^[1-9]\d*$/.test(invitedTelegramId)) {
        alert("Please enter a valid Telegram User ID.");
        telegramIdInput.focus();
        return;
    }

    codeBox.textContent = "";
    resultBox.style.display = "none";

    const oldCopyButton =
        resultBox.querySelector(".copy-invite-button");

    if (oldCopyButton) {
        oldCopyButton.remove();
    }

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/admin-create-provider-invite",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData,
                    role: role,
                    invited_telegram_user_id: Number(invitedTelegramId)
                })
            }
        );

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.detail || "Could not create invitation."
            );
        }

        codeBox.textContent = data.invite_code;
        resultBox.style.display = "block";

        const copyButton = document.createElement("button");
        copyButton.className = "copy-invite-button";
        copyButton.textContent = "📋 COPY INVITATION CODE";

        copyButton.onclick = async () => {
            try {
                await navigator.clipboard.writeText(data.invite_code);
                alert("Invitation code copied successfully.");
            } catch (error) {
                alert("Could not copy code. Please copy it manually.");
            }
        };

        resultBox.appendChild(copyButton);

    } catch (error) {
        console.error("Provider invitation error:", error);
        alert(error.message || "Could not create invitation.");
    }
}


async function adminProviderAction(providerId, action) {
    const initData = window.Telegram?.WebApp?.initData;

    if (!initData) {
        alert("Please open Sheger Bingo through Telegram.");
        return;
    }

    const actionMessages = {
        approve: "approve",
        suspend: "suspend",
        reactivate: "reactivate",
        remove: "remove"
    };

    const actionText = actionMessages[action];

    if (!actionText) {
        alert("Invalid provider action.");
        return;
    }

    let confirmMessage = "";

    if (action === "remove") {
        confirmMessage =
            "Are you sure you want to REMOVE this provider? Their record and activity history will be preserved, but their provider access will be disabled.";
    } else {
        confirmMessage =
            `Are you sure you want to ${actionText} this provider?`;
    }

    if (!confirm(confirmMessage)) {
        return;
    }

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/admin-provider-approval",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData,
                    provider_id: providerId,
                    action: action
                })
            }
        );

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.detail || "Provider action failed.");
        }

        alert(`Provider successfully ${actionText}d.`);

        await showAdminProviders();

    } catch (error) {
        console.error("Provider action error:", error);
        alert(error.message || "Could not update provider.");
    }
}

async function adminProviderRoleChange(providerId, newRole) {
    const initData = window.Telegram?.WebApp?.initData;

    if (!initData) {
        alert("Please open Sheger Bingo through Telegram.");
        return;
    }

    if (!confirm(`Are you sure you want to change this provider's role to ${newRole}?`)) {
        return;
    }

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/admin-provider-role",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData,
                    provider_id: providerId,
                    new_role: newRole
                })
            }
        );

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.detail || "Could not change provider role.");
        }

        alert(`Provider role successfully changed to ${newRole}.`);

        await showAdminProviders();

    } catch (error) {
        console.error("Provider role change error:", error);
        alert(error.message || "Could not change provider role.");
    }
}

function showAdminMenu() {
    const adminHome = document.getElementById("adminHome");
    const adminPlayers = document.getElementById("adminPlayers");
    const adminProviders = document.getElementById("adminProviders");
    const historyPage = document.getElementById("adminProviderRoleHistory");
    const adminMenu = document.querySelector(".admin-menu");

    if (adminHome) {
        adminHome.style.display = "none";
    }

    if (adminPlayers) {
        adminPlayers.style.display = "none";
    }

    if (adminProviders) {
        adminProviders.style.display = "none";
    }

    if (historyPage) {
        historyPage.style.display = "none";
    }

    if (adminMenu) {
        adminMenu.style.setProperty("display", "grid", "important");
    }
}

async function loadProviderPlayers(page = 1) {
    const initData = window.Telegram?.WebApp?.initData;

    if (!initData) {
        alert("Please open Sheger Bingo through Telegram.");
        return;
    }

    const playersList = document.getElementById("providerPlayersList");
    const totalPlayers = document.getElementById("providerTotalPlayers");

    if (!playersList || !totalPlayers) return;

    playersList.textContent = "Loading players...";

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/provider-players",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData,
                    page: page,
                    page_size: 50
                })
            }
        );

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.detail || "Could not load players.");
        }

        totalPlayers.textContent = `Total Players: ${data.total_players}`;

        playersList.innerHTML = "";

        if (!data.players || data.players.length === 0) {
            playersList.textContent = "No players registered yet.";
            return;
        }

        data.players.forEach(player => {
            const playerCard = document.createElement("div");
            playerCard.className = "admin-stat-card";

            const name = document.createElement("p");
            name.textContent = player.first_name || "Unknown";

            const status = document.createElement("p");
            status.textContent = `Status: ${player.status}`;

            const date = document.createElement("p");
            date.textContent = player.created_at
                ? `Registered: ${new Date(player.created_at).toLocaleDateString()}`
                : "Registration date unavailable";

            playerCard.appendChild(name);
            playerCard.appendChild(status);
            playerCard.appendChild(date);

            playersList.appendChild(playerCard);
        });
        const pagination = document.createElement("div");
        pagination.style.display = "flex";
        pagination.style.justifyContent = "center";
        pagination.style.gap = "10px";
        pagination.style.marginTop = "15px";

        if (data.page > 1) {
            const previousButton = document.createElement("button");
            previousButton.textContent = "← PREVIOUS";
            previousButton.onclick = () => loadProviderPlayers(data.page - 1);
            pagination.appendChild(previousButton);
        }

        const pageInfo = document.createElement("span");
        pageInfo.textContent = `Page ${data.page} of ${data.total_pages}`;
        pagination.appendChild(pageInfo);

        if (data.page < data.total_pages) {
            const nextButton = document.createElement("button");
            nextButton.textContent = "NEXT →";
            nextButton.onclick = () => loadProviderPlayers(data.page + 1);
            pagination.appendChild(nextButton);
        }

        playersList.appendChild(pagination);

    } catch (error) {
        console.error("Provider players error:", error);
        playersList.textContent = error.message || "Could not load players.";
    }
}


async function checkProviderInvitationAccess() {
    const button = document.getElementById("providerInviteMenuButton");
    const initData = window.Telegram?.WebApp?.initData;

    if (!button) return;

    button.style.display = "none";

    if (!initData) return;

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/provider-invitation-status",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData
                })
            }
        );

        if (!response.ok) return;

        const data = await response.json();

        if (data.has_invitation === true) {
            button.style.display = "flex";
        }

    } catch (error) {
        console.error("Provider invitation access check failed:", error);
    }
}


async function checkProviderAccess() {
    const button = document.getElementById("providerMenuButton");
    const initData = window.Telegram?.WebApp?.initData;

    if (!button) return;

    button.style.display = "none";

    if (!initData) return;

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/provider-dashboard-stats",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData
                })
            }
        );

        if (!response.ok) {
            console.warn("Provider access HTTP status:", response.status);
            return;
        }

        const data = await response.json();

        if (data.success) {
            button.style.display = "flex";
        }
    } catch (error) {
        console.error("Provider access check failed:", error);
    }
}
document.addEventListener("DOMContentLoaded", () => {
    checkProviderAccess();
    checkProviderInvitationAccess();
});

function providerLogout() {
    showPage("menu");
    checkProviderAccess();
}


async function showProviderInvite() {
    const initData = window.Telegram?.WebApp?.initData;
    const codeInput = document.getElementById("providerInviteCodeInput");
    const message = document.getElementById("providerInviteMessage");

    if (!initData) {
        alert("Please open Sheger Bingo through Telegram.");
        return;
    }

    if (message) {
        message.textContent = "Checking invitation...";
    }

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/provider-invitation-status",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData
                })
            }
        );

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.detail || "Could not check invitation."
            );
        }

        if (!data.has_invitation) {
            alert("You do not have a valid staff invitation.");
            showMenu();
            return;
        }

        showPage("providerInvite");

        if (codeInput) {
            codeInput.value = "";
        }

        if (message) {
            message.textContent = "";
        }

    } catch (error) {
        console.error("Provider invitation check error:", error);
        alert(error.message || "Could not check invitation.");
        showMenu();
    }
}



async function acceptProviderInvitation() {
    const codeInput = document.getElementById("providerInviteCodeInput");
    const message = document.getElementById("providerInviteMessage");

    const inviteCode = codeInput.value.trim();
    const initData = window.Telegram?.WebApp?.initData;

    if (!initData) {
        message.textContent = "Please open Sheger Bingo through Telegram.";
        return;
    }

    if (!inviteCode) {
        message.textContent = "Please enter your invitation code.";
        return;
    }

    message.textContent = "Checking invitation...";

    try {
        const response = await fetch(
            "https://sheger-bingo-46xx.onrender.com/provider-accept-invite",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    init_data: initData,
                    invite_code: inviteCode
                })
            }
        );

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.detail || "Invitation could not be accepted."
            );
        }

        message.textContent =
            "✓ Invitation accepted! Waiting for admin approval.";

        codeInput.value = "";

    } catch (error) {
        console.error("Provider invitation acceptance error:", error);

        message.textContent =
            error.message || "Could not accept invitation.";
    }
}


