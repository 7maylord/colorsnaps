// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";

interface IColorSnapDailyResults {
    function getPlayerResult(uint256 day, address player)
        external view returns (bool joined, bool submitted, bool finalized, bool solved, uint256 submittedAt);
}

interface IColorSnapArcadeLegacy {
    function points(address player) external view returns (uint256);
    function completedGames(address player) external view returns (uint256);
    function playerCount() external view returns (uint256);
    function getLeaderboard(uint256 offset, uint256 limit) external view returns (LegacyEntry[] memory);
    function getGame(uint256 gameId) external view returns (address, uint8, uint8, uint256, bool, bool);
    function getPublicResultCiphertext(uint256 gameId) external view returns (ebool);
}

interface IGaslessDailyResults {
    function getPlayerResult(uint256 day, address player)
        external view returns (bool joined, bool submitted, bool finalized, bool solved, uint256 submittedAt);
}

struct LegacyEntry { address player; uint256 points; uint256 completedGames; }

/// @title ColorSnapArcadeGasless
/// @notice Classic and Daily points with an optional sponsor relayer, so a wallet with no ETH can play.
/// @dev Only a proof-verified win/loss boolean is public; patterns and guesses stay encrypted.
/// Points and completed games from the earlier ColorSnapArcade (`legacy`) are added to this
/// contract's totals, so players keep their history.
contract ColorSnapArcadeGasless is ZamaEthereumConfig, EIP712 {
    struct Game {
        address player;
        uint8 size;
        uint8 status; // 0 missing, 1 active, 2 submitted, 3 cancelled
        uint256 createdAt;
        bool finalized;
        bool solved;
        euint8[7] target;
        ebool encryptedSolved;
    }
    struct LeaderboardEntry { address player; uint256 points; uint256 completedGames; }

    IColorSnapArcadeLegacy public immutable legacy;
    IGaslessDailyResults public immutable daily;
    address public immutable relayer;
    bytes32 public constant SUBMIT_TYPEHASH = keccak256("SubmitSolution(address player,uint256 gameId,bytes32 inputHash,uint256 nonce,uint256 deadline)");
    uint256 public nextGameId = 1;
    mapping(address => uint256) public nonces;
    mapping(bytes32 => bool) public usedCreatePermits;
    mapping(uint256 => bool) public legacyFinalized;
    mapping(uint256 => Game) private games;
    mapping(address => uint256[]) private playerGames;
    mapping(address => uint256) public completedGames;
    mapping(address => uint256) public points;
    mapping(uint256 => mapping(address => bool)) public dailyClaimed;
    address[] private players;
    mapping(address => bool) private registered;

    event GameCreated(uint256 indexed gameId, address indexed player, uint8 size);
    event SolutionSubmitted(uint256 indexed gameId, address indexed player);
    event ClassicFinalized(uint256 indexed gameId, address indexed player, bool solved, uint256 totalPoints);
    event LegacyClassicFinalized(uint256 indexed gameId, address indexed player, bool solved, uint256 totalPoints);
    event DailyClaimed(uint256 indexed day, address indexed player, uint256 totalPoints);
    event GameEnded(uint256 indexed gameId, address indexed player);

    /// @param legacy_ The earlier Arcade whose points and players carry over.
    /// @param daily_ The Daily contract whose verified wins can be claimed.
    /// @param relayer_ The sponsor address allowed to create and submit on a player's behalf.
    constructor(IColorSnapArcadeLegacy legacy_, IGaslessDailyResults daily_, address relayer_) EIP712("ColorSnap Arcade", "1") {
        require(address(legacy_) != address(0) && address(daily_) != address(0) && relayer_ != address(0), "Invalid configuration");
        legacy = legacy_;
        daily = daily_;
        relayer = relayer_;
    }

    /// @notice Bottle count for the next Classic puzzle: 5, then 6 after 10 games, 7 after 30 (legacy games count).
    function nextPuzzleSize(address player) public view returns (uint8) {
        uint256 completed = totalCompletedGames(player);
        return completed >= 30 ? 7 : completed >= 10 ? 6 : 5;
    }

    /// @notice Points earned here plus points from the legacy Arcade.
    function totalPoints(address player) public view returns (uint256) { return points[player] + legacy.points(player); }
    /// @notice Completed games here plus completed games on the legacy Arcade.
    function totalCompletedGames(address player) public view returns (uint256) { return completedGames[player] + legacy.completedGames(player); }

    /// @notice Creates a Classic puzzle for the caller, who pays the gas.
    function createClassicGame() external returns (uint256 gameId) { return _create(msg.sender); }

    /// @notice Sponsored creation: the relayer creates a puzzle for `player` and pays the gas.
    /// @dev The server verifies the player's Zama decryption permit before using this trusted relay;
    /// each permit hash can be used once.
    function createClassicGameFor(address player, bytes32 permitHash) external returns (uint256 gameId) {
        require(msg.sender == relayer, "Only relayer");
        require(player != address(0) && permitHash != bytes32(0) && !usedCreatePermits[permitHash], "Invalid permit");
        usedCreatePermits[permitHash] = true;
        return _create(player);
    }

    /// @dev Shuffles the pattern with encrypted random swaps and lets only `player` decrypt it.
    function _create(address player) internal returns (uint256 gameId) {
        gameId = nextGameId++;
        Game storage g = games[gameId];
        g.player = player;
        g.size = nextPuzzleSize(player);
        g.status = 1;
        g.createdAt = block.timestamp;
        euint8[7] memory items;
        for (uint8 i; i < g.size; ++i) items[i] = FHE.asEuint8(i);
        // Odd-even transposition network: random encrypted swaps preserve a
        // permutation and use fewer FHE operations than sorting random keys.
        // Seven bottles use five rounds to remain within the FHE HCU limit.
        uint8 rounds = g.size == 7 ? 5 : g.size;
        for (uint8 round; round < rounds; ++round) {
            for (uint8 j = round % 2; j + 1 < g.size; j += 2) _swap(items, j);
        }
        for (uint8 i; i < g.size; ++i) {
            g.target[i] = items[i];
            FHE.allowThis(g.target[i]);
            FHE.allow(g.target[i], player);
        }
        playerGames[player].push(gameId);
        _register(player);
        emit GameCreated(gameId, player, g.size);
    }

    /// @dev Swaps two neighbours when an encrypted coin flip is true, without revealing the outcome.
    function _swap(euint8[7] memory items, uint256 j) internal {
        ebool swap = FHE.randEbool();
        (items[j], items[j + 1]) = (
            FHE.select(swap, items[j + 1], items[j]), FHE.select(swap, items[j], items[j + 1])
        );
    }

    /// @notice Submits the caller's encrypted arrangement, paying the gas themselves.
    function submitSolution(uint256 gameId, externalEuint8[] calldata input, bytes calldata proof) external {
        _submit(gameId, msg.sender, input, proof);
    }

    /// @notice Sponsored submission: the relayer pays the gas for the player's encrypted arrangement.
    /// @dev The encrypted proof is bound to the relayer; the player signs the exact input and a one-use nonce.
    function submitSolutionFor(uint256 gameId, address player, externalEuint8[] calldata input, bytes calldata proof, uint256 deadline, bytes calldata signature) external {
        require(msg.sender == relayer, "Only relayer");
        require(block.timestamp <= deadline, "Authorization expired");
        require(SignatureChecker.isValidSignatureNow(player, submitDigest(gameId, player, input, proof, deadline), signature), "Invalid signature");
        nonces[player]++;
        _submit(gameId, player, input, proof);
    }

    /// @notice EIP-712 digest the player signs to authorize a sponsored submission.
    function submitDigest(uint256 gameId, address player, externalEuint8[] calldata input, bytes calldata proof, uint256 deadline) public view returns (bytes32) {
        bytes32 inputHash = keccak256(abi.encode(input, keccak256(proof)));
        return _hashTypedDataV4(keccak256(abi.encode(SUBMIT_TYPEHASH, player, gameId, inputHash, nonces[player], deadline)));
    }

    /// @dev Compares the encrypted guess with the pattern under FHE; only the win/loss boolean is made publicly decryptable.
    function _submit(uint256 gameId, address player, externalEuint8[] calldata input, bytes calldata proof) internal {
        Game storage g = games[gameId];
        require(g.player == player && g.status == 1, "Game unavailable");
        require(input.length == g.size, "Wrong bottle count");
        ebool solved = FHE.asEbool(true);
        for (uint8 i; i < g.size; ++i) {
            euint8 value = FHE.fromExternal(input[i], proof);
            FHE.allowThis(value);
            solved = FHE.and(solved, FHE.eq(g.target[i], value));
        }
        g.encryptedSolved = solved;
        g.status = 2;
        FHE.allowThis(solved);
        FHE.makePubliclyDecryptable(solved);
        emit SolutionSubmitted(gameId, player);
    }

    /// @notice Returns the encrypted pattern handles so the player can user-decrypt their own puzzle.
    function getPuzzleCiphertexts(uint256 gameId) external view returns (euint8[] memory target) {
        Game storage g = games[gameId];
        require(g.player == msg.sender, "Not your game");
        target = new euint8[](g.size);
        for (uint8 i; i < g.size; ++i) target[i] = g.target[i];
    }

    /// @notice Returns the encrypted win/loss handle to request its public decryption.
    function getPublicResultCiphertext(uint256 gameId) external view returns (ebool) {
        Game storage g = games[gameId];
        require(g.status == 2, "Result unavailable");
        return g.encryptedSolved;
    }

    /// @notice Records a Classic result after checking the KMS decryption proof; a win awards 10 points.
    function finalizeResult(uint256 gameId, uint256[] calldata cleartexts, bytes calldata proof) external {
        Game storage g = games[gameId];
        require(g.status == 2 && !g.finalized, "Already finalized or unavailable");
        require(cleartexts.length == 1 && cleartexts[0] <= 1, "Invalid result");
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(g.encryptedSolved);
        FHE.checkSignatures(handles, abi.encode(cleartexts[0] == 1), proof);
        g.finalized = true;
        g.solved = cleartexts[0] == 1;
        completedGames[g.player]++;
        if (g.solved) points[g.player] += 10;
        emit ClassicFinalized(gameId, g.player, g.solved, totalPoints(g.player));
    }

    /// @notice Settles submitted games on the earlier Arcade whose finalizer used incompatible proof encoding.
    function finalizeLegacyResult(uint256 gameId, uint256[] calldata cleartexts, bytes calldata proof) external {
        (address player,, uint8 status,, bool finalized,) = legacy.getGame(gameId);
        require(player != address(0) && status == 2 && !finalized && !legacyFinalized[gameId], "Legacy result unavailable");
        require(cleartexts.length == 1 && cleartexts[0] <= 1, "Invalid result");
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(legacy.getPublicResultCiphertext(gameId));
        FHE.checkSignatures(handles, abi.encode(cleartexts[0] == 1), proof);
        legacyFinalized[gameId] = true;
        completedGames[player]++;
        if (cleartexts[0] == 1) points[player] += 10;
        _register(player);
        emit LegacyClassicFinalized(gameId, player, cleartexts[0] == 1, totalPoints(player));
    }

    /// @notice Awards 20 points once per day for a proof-verified Daily win.
    function claimDaily(uint256 day) external {
        require(!dailyClaimed[day][msg.sender], "Daily already claimed");
        (,, bool finalized, bool solved,) = daily.getPlayerResult(day, msg.sender);
        require(finalized && solved, "No verified Daily win");
        dailyClaimed[day][msg.sender] = true;
        _register(msg.sender);
        points[msg.sender] += 20;
        emit DailyClaimed(day, msg.sender, totalPoints(msg.sender));
    }

    /// @notice Abandons an active Classic game without awarding points.
    function endGame(uint256 gameId) external {
        Game storage g = games[gameId];
        require(g.player == msg.sender && g.status == 1, "Game unavailable");
        g.status = 3;
        emit GameEnded(gameId, msg.sender);
    }

    /// @notice Returns a game's public metadata; the pattern itself is never returned in clear.
    function getGame(uint256 gameId) external view returns (address player, uint8 size, uint8 status, uint256 createdAt, bool finalized, bool solved) {
        Game storage g = games[gameId];
        return (g.player, g.size, g.status, g.createdAt, g.finalized, g.solved);
    }
    /// @notice Lists the Classic game ids created on this contract by a player.
    function getPlayerGames(address player) external view returns (uint256[] memory) { return playerGames[player]; }
    /// @notice Number of players across this contract and the legacy Arcade.
    function playerCount() external view returns (uint256) { return _mergedPlayers().length; }

    /// @notice Returns players from both Arcades ranked by total points, paginated.
    /// @dev Sorts every player in a view call; fine for a testnet-sized player list.
    function getLeaderboard(uint256 offset, uint256 limit) external view returns (LeaderboardEntry[] memory entries) {
        require(limit <= 100, "Limit too large");
        address[] memory merged = _mergedPlayers();
        LeaderboardEntry[] memory ranked = new LeaderboardEntry[](merged.length);
        for (uint256 i; i < merged.length; ++i) {
            address player = merged[i];
            ranked[i] = LeaderboardEntry(player, totalPoints(player), totalCompletedGames(player));
        }
        for (uint256 i; i < ranked.length; ++i) {
            for (uint256 j; j + 1 < ranked.length - i; ++j) {
                if (ranked[j].points < ranked[j + 1].points ||
                    (ranked[j].points == ranked[j + 1].points && uint160(ranked[j].player) > uint160(ranked[j + 1].player))) {
                    (ranked[j], ranked[j + 1]) = (ranked[j + 1], ranked[j]);
                }
            }
        }
        if (offset >= ranked.length) return new LeaderboardEntry[](0);
        uint256 size = ranked.length - offset;
        if (size > limit) size = limit;
        entries = new LeaderboardEntry[](size);
        for (uint256 i; i < size; ++i) entries[i] = ranked[offset + i];
    }

    /// @dev Legacy players followed by new players, without duplicates.
    function _mergedPlayers() internal view returns (address[] memory result) {
        uint256 oldCount = legacy.playerCount();
        address[] memory all = new address[](oldCount + players.length);
        uint256 count;
        for (uint256 offset; offset < oldCount; offset += 100) {
            LegacyEntry[] memory batch = legacy.getLeaderboard(offset, 100);
            for (uint256 i; i < batch.length; ++i) all[count++] = batch[i].player;
        }
        for (uint256 i; i < players.length; ++i) {
            bool found;
            for (uint256 j; j < count; ++j) if (all[j] == players[i]) { found = true; break; }
            if (!found) all[count++] = players[i];
        }
        result = new address[](count);
        for (uint256 i; i < count; ++i) result[i] = all[i];
    }

    /// @dev Adds a wallet to this contract's player list the first time it plays.
    function _register(address player) internal {
        if (!registered[player]) { registered[player] = true; players.push(player); }
    }
}
