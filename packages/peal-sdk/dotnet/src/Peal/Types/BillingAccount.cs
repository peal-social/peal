using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The billing account a workspace is on: who pays for it, a person or a partner, across every workspace of the account, which share one plan and count their channels together. The billing workspace holds the subscription.
/// </summary>
[Serializable]
public record BillingAccount : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the workspace that bills the account, where its plan is ordered.
    /// </summary>
    [JsonPropertyName("billingWorkspaceId")]
    public required string BillingWorkspaceId { get; set; }

    /// <summary>
    /// The billing workspace's name, for a member of it. Null for anyone else.
    /// </summary>
    [JsonPropertyName("billingWorkspaceName")]
    public string? BillingWorkspaceName { get; set; }

    /// <summary>
    /// The billing account's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The account's other workspaces that the reader is a member of.
    /// </summary>
    [JsonPropertyName("otherWorkspaces")]
    public IEnumerable<AccountWorkspace> OtherWorkspaces { get; set; } =
        new List<AccountWorkspace>();

    /// <summary>
    /// Whether the account is a partner's: its home workspace and the workspaces it owns.
    /// </summary>
    [JsonPropertyName("partner")]
    public required bool Partner { get; set; }

    /// <summary>
    /// Whether the reader pays for the account.
    /// </summary>
    [JsonPropertyName("payer")]
    public required bool Payer { get; set; }

    /// <summary>
    /// The open offer to hand this workspace to another payer, shown to the payer and to the owner it is offered to. Null otherwise.
    /// </summary>
    [JsonPropertyName("transfer")]
    public BillingTransfer? Transfer { get; set; }

    /// <summary>
    /// How many workspaces the account holds, this one included.
    /// </summary>
    [JsonPropertyName("workspaces")]
    public required int Workspaces { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
