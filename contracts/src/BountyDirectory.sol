// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title BountyDirectory — where a bounty's curators say which panel is theirs, and who sits on it
/// @notice Deployed on the bounty's own chain (Kusama or Polkadot Asset Hub, next to the bounty). The bounty's
///         curator multisig calls `setPanel` from its own account: this panel, and the app accounts of the
///         curators. Each entry is stored under the account that wrote it, so nobody can write for anyone else.
///
///         This contract can't see the bounty pallet or the proxy pallet, so it doesn't decide who may speak for
///         a bounty. Apps do, with plain reads on the same chain: the bounty's current curator, its current
///         proxies (types that can act on bounties), and then their entries here; the newest one wins. So an
///         entry from a multisig whose proxy governance removed simply stops counting, and a newer entry from
///         the curators replaces the roster or moves the panel. `clear` withdraws an entry.
///
///         Nothing is paid or held here; an entry costs the caller a small storage deposit.
contract BountyDirectory {
    uint256 public constant MAX_CURATORS = 32;

    struct Entry {
        string panelChain;   // where the panel lives, e.g. "paseo-asset-hub"
        address panel;       // the panel contract there (zero: withdrawn)
        address[] curators;  // the curators' app accounts (H160) on the panel's chain
        uint64 updatedAt;
        uint32 blockNumber;
        uint32 version;      // counts this account's updates for this bounty
    }

    mapping(bytes32 => mapping(address => Entry)) private _entries; // bountyKey → writer → entry

    event PanelSet(bytes32 indexed bountyKey, address indexed by, address panel, uint256 curators, uint32 version);

    error BadInput(string what);

    function bountyKey(string memory network, string memory pallet, uint32 bountyId) public pure returns (bytes32) {
        return keccak256(abi.encode(network, pallet, bountyId));
    }

    /// @notice Name this bounty's panel and its curators. Called by the bounty's curator multisig from its own account.
    function setPanel(string calldata network, string calldata pallet, uint32 bountyId, string calldata panelChain, address panel, address[] calldata curators)
        external
    {
        if (bytes(network).length == 0 || bytes(network).length > 32 || bytes(pallet).length == 0 || bytes(pallet).length > 32) revert BadInput("bounty");
        if (bytes(panelChain).length == 0 || bytes(panelChain).length > 32) revert BadInput("panelChain");
        if (panel == address(0)) revert BadInput("panel");
        if (curators.length == 0 || curators.length > MAX_CURATORS) revert BadInput("curators");
        for (uint256 i; i < curators.length; ++i) {
            if (curators[i] == address(0)) revert BadInput("curator");
            for (uint256 j; j < i; ++j) if (curators[j] == curators[i]) revert BadInput("duplicate curator");
        }
        _write(bountyKey(network, pallet, bountyId), panelChain, panel, curators);
    }

    /// @notice Withdraw this account's entry: the bounty has no official panel from it any more.
    function clear(string calldata network, string calldata pallet, uint32 bountyId) external {
        _write(bountyKey(network, pallet, bountyId), "", address(0), new address[](0));
    }

    function _write(bytes32 key, string memory panelChain, address panel, address[] memory curators) private {
        Entry storage e = _entries[key][msg.sender];
        e.panelChain = panelChain;
        e.panel = panel;
        e.curators = curators;
        e.updatedAt = uint64(block.timestamp);
        e.blockNumber = uint32(block.number);
        e.version += 1;
        emit PanelSet(key, msg.sender, panel, curators.length, e.version);
    }

    function entryOf(bytes32 key, address writer) external view returns (Entry memory) { return _entries[key][writer]; }

    /// @notice Entries of several writers at once (the bounty's curator and each of its proxies).
    function entriesOf(bytes32 key, address[] calldata writers) external view returns (Entry[] memory out) {
        out = new Entry[](writers.length);
        for (uint256 i; i < writers.length; ++i) out[i] = _entries[key][writers[i]];
    }
}
